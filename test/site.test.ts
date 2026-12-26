import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { checkFrozen, readFrozen } from '../scripts/lib/frozen';
import { PRODUCT_NAME, REPO_URL, SITE_URL } from '../src/core/brand';
import { MAX_OPENINGS_PER_TX } from '../src/core/limits';
import { OFFICER_DAILY_CAP } from '../src/core/org-setup';
import { copy as panelCopy, fill } from '../src/org/strings';
import { pageMode } from '../src/recipient/config';
import { copy as phoneCopy, strings as phoneStrings } from '../src/recipient/strings';
import { EVIDENCE_TXS, siteDetailsHtml } from '../src/site/details';
import { DETAILS_IMAGES, LARGE_IMAGES, PHONE_IMAGES, SITE_IMAGES, siteIndexCsp, siteIndexHtml } from '../src/site/page';
import type { RecordedRun } from '../src/site/recorded';
import { storyFacts } from '../src/site/story';
import { APPROVE, APPROVED, ASK, NEED, STEPS } from '../src/site/visit';

const root = resolve(import.meta.dirname, '..');
const read = (name: string) => readFileSync(resolve(root, 'src/site', name), 'utf8');
const styles = (name: string) => ['base.css', 'common.css', name].map(read).join('\n');
const story = storyFacts(JSON.parse(read('recorded-run.json')) as RecordedRun, (hash) => checkFrozen(hash, readFrozen(hash)));
const page = (repoUrl = '') => siteIndexHtml({ styles: styles('styles.css'), script: '', repoUrl, story });
const details = (repoUrl = '') => siteDetailsHtml({ styles: styles('details.css'), script: '', repoUrl, story });
/** What a text names in bold: the buttons and screens to look for. */
const names = (html: string) => [...html.matchAll(/<b>([^<]+)<\/b>/g)].map(([, name]) => name!);
/** Finds a text of the product, with any value in the place of a `{name}`. */
const known = (...tables: object[]) => {
  const texts = (table: object): string[] => Object.values(table).flatMap((value) => (typeof value === 'string' ? [value] : value && typeof value === 'object' ? texts(value) : []));
  const patterns = tables.flatMap(texts).filter((text) => /[a-z]{3}/i.test(text.replace(/\{\w+\}/g, '')))
    .map((text) => new RegExp(`^${text.replace(/[.*+?^$()|[\]\\]/g, '\\$&').replace(/\{\w+\}/g, '[\\d.]+')}$`));
  return (text: string) => patterns.some((pattern) => pattern.test(text));
};
const PAGES = [['the story', page], ['the details', details]] as const;
/** What the page says, without markup and the pages of code in its head. */
const words = (html: string) => html.split('<body>').at(-1)!.split('<script>')[0]!.replace(/<symbol[\s\S]*?<\/symbol>/g, '')
  .replace(/<br[^>]*>/g, '').replace(/<\/?(?:b|span|bdi|code|strong|i)\b[^>]*>/g, '').replace(/<[^>]+>/g, '\n').replace(/[ \t]+/g, ' ');
const scenes = (html: string) => [...html.matchAll(/<article class="scene[^"]*" id="([^"]+)">([\s\S]*?)<\/article>/g)].map(([, id, body]) => ({ id: id!, body: body! }));

/** The day of the payment as the phone writes it. */
const receivedOn = story.received.split(',')[0]!;

describe('the site', () => {
  it.each(PAGES)('loads nothing from outside the site: %s', (_name, build) => {
    const html = build();
    expect(html).not.toMatch(/<script[^>]+src=/i);
    expect(html).not.toMatch(/<link[^>]+rel="stylesheet"/i);
    expect(html).not.toMatch(/@import|url\(\s*['"]?https?:/i);
    expect(html).toContain(`content="${siteIndexCsp()}"`);
    expect(siteIndexCsp()).toContain("img-src 'self' data:");
  });

  it('shows every image it ships, and stores for offline use only what a phone shows', () => {
    const shown = (html: string) => {
      const sources = [...html.matchAll(/\s(?:src|srcset|imagesrcset)="([^"]+)"/g)].flatMap((m) => m[1]!.split(',').map((part) => part.trim().split(/\s+/)[0]!));
      for (const [, href] of html.matchAll(/<link rel="preload"[^>]* href="([^"]+)"/g)) sources.push(href!);
      return [...new Set(sources)].map((source) => source.replace(/^img\//, '')).sort();
    };
    expect(shown(page())).toEqual([...PHONE_IMAGES, ...LARGE_IMAGES].sort());
    expect(shown(details())).toEqual(['hold-front.webp', 'hold.webp', 'team-table.webp']);
    expect(DETAILS_IMAGES).toEqual(['hold-front.webp']);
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

  it('tells the story in seven steps: one heading, one short sentence and one place to press', () => {
    const all = scenes(page());
    expect(all.map(({ id }) => id)).toEqual(STEPS.map(({ id }) => id));
    expect(all).toHaveLength(7);
    for (const [index, { id, body }] of all.entries()) {
      expect(body.match(/<h[12]\b/g), id).toHaveLength(1);
      expect(body.match(/<p class="line">/g), id).toHaveLength(1);
      const { line } = STEPS[index]!;
      expect(line.split(' ').length, line).toBeLessThanOrEqual(12);
      expect(words(body).replace(/\n+/g, '\n'), id).toContain(line);
    }
    // Nothing else is there to read but the screens, the ledger's answers and the line that says what is recorded.
    const said = all.map(({ body }) => words(body.replace(/<div class="phone"[\s\S]*?<img src="img\/hand|<div class="panel"[\s\S]*?<\/button>/g, '<')).split('\n').map((line) => line.trim()).filter(Boolean));
    for (const [index, lines] of said.entries()) expect(lines.join(' ').split(/\s+/).length, `${STEPS[index]!.id}: ${lines.join(' | ')}`).toBeLessThan(40);
  });

  it('says on the first screen what it is for, and asks nobody for airplane mode', () => {
    const [evening, night] = STEPS;
    expect(`${evening.small} ${evening.big}`.replaceAll('|', '')).toBe('Cash support sign-up that works with no signal');
    expect(evening.line).toMatch(/sign up on their own phone[\s\S]*Your team approves and pays/);
    // The next heading says something new.
    expect(night.big.replace('|', '')).not.toBe(evening.big.replace('|', ''));
    for (const { small, big, line } of STEPS) expect(`${small} ${big} ${line}`).not.toMatch(/airplane/i);
    // The switch says that it is a trial, and what it stands for; at the end it brings the signal back.
    const switches = [...page().matchAll(/<button class="switch[^>]*aria-describedby="([^"]+)"/g)].map(([, id]) => id);
    expect(switches).toEqual(['try-it', 'signal-back-band']);
    expect(words(page())).toMatch(/Try it Airplane mode stands in for a village with no signal\./);
    for (const id of ['signal-back', 'signal-back-band']) expect(page()).toMatch(new RegExp(`id="${id}"[^>]*>Bring the (?:<br>)?signal back<`));
    // Neither the search result nor the details page make it a condition.
    const [, description = ''] = /name="description" content="([^"]+)"/.exec(page())!;
    expect(description + /<title>([^<]+)/.exec(page())![1]).not.toMatch(/airplane/i);
    const register = details().split('<h2>Register</h2>')[1]!.split('<details')[0]!;
    expect(register).not.toMatch(/airplane/i);
    for (const [sentence] of words(details()).matchAll(/[^.\n]*airplane mode[^.\n]*\./gi)) expect(sentence).toMatch(/^\s*(?:To |With the phone still)/);
  });

  it('has a place to press in every scene, and names each part of the way', () => {
    const html = page();
    const where: Record<string, RegExp> = {
      evening: /role="switch"/, night: /class="create"/, code: /<button class="button"[^>]*data-to="table">Show the officer</, table: /<button class="approve"[^>]*data-to="refused"/,
      refused: /<button class="button"[^>]*data-to="paid">Pay with Farfield</, paid: /role="switch"/, morning: /<a class="button" href="#use">Now use it yourself</,
    };
    for (const { id, body } of scenes(html)) expect(body, id).toMatch(where[id]!);
    const parts = html.split('<nav class="parts"')[1]!.split('</nav>')[0]!;
    expect([...parts.matchAll(/href="#([^"]+)" aria-label="([^"]+)"/g)].map(([, id, label]) => [id, label])).toEqual(
      STEPS.map(({ id, small, big }, index) => [id, `Step ${index + 1} of 7: ${small} ${big}`.replaceAll('|', '')]));
  });

  it('ends in a door for each of the three roles, and leaves everything else to the details page', () => {
    const html = page();
    const end = html.split('</article>').at(-1)!;
    expect(end.match(/<section/g)).toHaveLength(1);
    const use = end.split('<section class="use" id="use"')[1]!.split('</section>')[0]!;
    expect(use).toContain('Now use it.');
    // The demo and the app are two things, and this is where the one ends and the other begins.
    expect(words(use)).toContain('The demo ends here. Choose your role. The app works on the Stellar test network.');
    expect([...use.matchAll(/<a class="door[^"]*" href="([^"]+)">[\s\S]*?<span class="name">([^<]+)</g)].map(([, href, name]) => [href, name]))
      .toEqual([['org.html#register', 'I run a programme'], ['recorded.html#approve', 'I am the officer'], ['recipient.html', 'I am signing up']]);
    // The officer's step needs somebody who has just registered, so that door says that it shows a recording.
    expect(words(use.split('href="recorded.html#approve"')[1]!.split('</a>')[0]!)).toMatch(/recorded example/i);
    expect(use).toMatch(/href="report\.html">See an example payment report</);
    expect(use).toContain('QR code that opens www.farfield.cash/recipient.html');
    expect(use).toMatch(/href="recorded\.html">Watch the recorded run<[\s\S]*href="details\.html">How it works</);
    // The details page has a way into the app. The story leads to the doors, also for whoever does not want it: the app opens from there.
    const top = (from: string) => from.split('<header')[1]!.split('</header>')[0]!;
    expect(top(details())).toMatch(/<a class="button" href="org\.html">Open the app<\/a>/);
    expect(top(html)).toMatch(/<a class="button" href="#use">Now use it<small> Skip the demo<\/small><\/a>/);
    expect(html.split('<section class="use"')[0]).not.toContain('org.html');
    expect(details()).not.toContain('Skip the demo');
    expect(words(html)).not.toMatch(/trustline|claim hash|tranche|op_no_destination|Press the switch|Attest/i);
  });

  it('keeps the old addresses of the sections, on the page that has them now', () => {
    const script = read('main.ts');
    for (const id of ['signal', 'account', 'programmes', 'ledger', 'try', 'wallets']) {
      expect(details(), id).toMatch(new RegExp(`id="${id}"`));
      expect(page(), id).not.toMatch(new RegExp(`id="${id}"`));
      expect(/location\.replace/.test(script) && new RegExp(`[(|]${id}[|)]`).test(script), id).toBe(true);
    }
  });

  it('tells three ways to try it on the details page: one computer, the hosted page, the field', () => {
    const trySection = details().split('id="try"')[1]!.split('</section>')[0]!;
    expect([...trySection.matchAll(/<summary>([^<]+)<\/summary>/g)].map(([, title]) => title)).toEqual([
      'No phone? One computer', 'With your phone and this site', 'Field setup, no internet at all',
    ]);
    const one = trySection.split('No phone? One computer')[1]!.split('</ol>')[0]!;
    expect(one.match(/<li>/g)!.length).toBeLessThanOrEqual(4);
    expect(names(one)).toEqual([
      'Start', 'Use a practice phone', 'Create my key', 'I saved my backup', 'Continue', 'Send to the organisation panel in this browser',
      'Approve', `Pay ${story.amount} USDC`, 'See why a plain payment fails',
    ]);
    expect(one).toMatch(/href="org\.html"[\s\S]*practice phone[\s\S]*refused on the ledger/);
    const hosted = trySection.split('With your phone and this site')[1]!.split('</ol>')[0]!;
    expect(hosted.match(/<li>/g)).toHaveLength(4);
    expect(hosted).toMatch(/online[\s\S]*Ready offline on this phone[\s\S]*airplane mode[\s\S]*close the tab and reopen/i);
    const guide = readFileSync(resolve(root, 'docs/TRYING.md'), 'utf8');
    const phone = guide.split('## With your phone and the hosted site')[1]!.split('Follow [steps')[0]!;
    expect(phone).toMatch(/Continue[\s\S]*still in airplane mode[\s\S]*registration QR[\s\S]*HTTPS[\s\S]*Scan QR/i);
    expect(hosted).toMatch(/Continue[\s\S]*still in airplane mode[\s\S]*registration QR[\s\S]*camera/i);
    expect(names(hosted)).toEqual(['Ready offline on this phone', 'Create my key', 'I saved my backup', 'Continue', 'Start', 'Scan their code', 'Approve', `Pay ${story.amount} USDC`]);
    for (const steps of [hosted, phone]) expect(steps).not.toMatch(/reconnect|try again/i);
    const field = trySection.split('Field setup, no internet at all')[1]!.split('</ol>')[0]!;
    expect(field.match(/<li>/g)).toHaveLength(4);
    expect(field).toMatch(/npm run kiosk[\s\S]*local Wi-Fi/);
    expect(names(field)).toEqual(['Start', 'Register', 'Create my key', 'I saved my backup', 'Continue', 'Approve', 'Approve', `Pay ${story.amount} USDC`]);
    expect(words(details())).not.toMatch(/\bpanel\b(?! in this browser)|\battest\b/i);
  });

  // The app gets these names with its three steps. Where it still has the old ones there is nothing to compare.
  it.runIf('practiceOpen' in panelCopy)('calls every button and screen what the app and the phone call it', () => {
    const used = [...new Set(names(details()))];
    expect(used.length).toBeGreaterThan(12);
    const inProduct = known(panelCopy, phoneCopy);
    expect(used.filter((name) => !inProduct(name))).toEqual([]);
  });

  it('keeps two routes in the README, the others in docs/TRYING.md, and every local link alive', () => {
    const readme = readFileSync(resolve(root, 'README.md'), 'utf8');
    const guide = readFileSync(resolve(root, 'docs/TRYING.md'), 'utf8');
    const section = readme.split('## Try it yourself\n')[1]!.split('\n## ')[0]!;
    expect(section.match(/^### .+$/gm)).toEqual(['### 1. One tab, no phone', '### 2. One command: `npm run demo`']);
    expect(section).toMatch(/four minutes/);
    expect(section).toContain('](docs/TRYING.md)');
    for (const kept of ['npm run kiosk', 'airplane mode', 'FARFIELD_KIOSK_PORT', "connect-src 'self'", 'Six phone checks', 'Several people at once', 'Pay again']) {
      expect(guide, kept).toContain(kept);
    }
    // Headings as GitHub links them.
    const anchors = (text: string) => [...text.matchAll(/^#+ (.+)$/gm)].map(([, title]) =>
      title!.toLowerCase().replace(/[^\p{L}\p{N} _-]/gu, '').replaceAll(' ', '-'));
    const files = { 'README.md': readme, 'docs/TRYING.md': guide, 'docs/DEVELOPMENT.md': readFileSync(resolve(root, 'docs/DEVELOPMENT.md'), 'utf8') };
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
    for (const route of ['(#1-one-tab-no-phone)', '`npm run demo`', '(docs/TRYING.md)']) expect(first).toContain(route);
  });

  it('hides the README and evidence links while REPO_URL is empty', () => {
    for (const [name, build] of PAGES) {
      expect(build(), name).not.toMatch(/README|#try-it-yourself|EVIDENCE\.md/);
      expect(build('https://example.org/farfield/'), name).toContain('href="https://example.org/farfield#try-it-yourself"');
    }
    expect(details('https://example.org/farfield/')).toContain('href="https://example.org/farfield/blob/main/docs/EVIDENCE.md"');
  });

  it('links the public repository, at files and headings that are in it', () => {
    expect(REPO_URL).toBe('https://github.com/mryavascann/farfield');
    const links = [...new Set([page(REPO_URL), details(REPO_URL)].flatMap((html) => [...html.matchAll(/href="([^"]+)"/g)].map(([, href]) => href!)))]
      .filter((href) => href.startsWith(REPO_URL)).map((href) => href.slice(REPO_URL.length));
    expect(links.length).toBeGreaterThan(2);
    for (const link of links) {
      const [path, anchor] = link.replace(/^\/blob\/main\//, '').split('#');
      const text = readFileSync(resolve(root, path || 'README.md'), 'utf8');
      const headings = [...text.matchAll(/^#+ (.+)$/gm)].map(([, title]) => title!.toLowerCase().replace(/[^\w\- ]/g, '').replaceAll(' ', '-'));
      if (anchor) expect(headings, link).toContain(anchor);
    }
  });

  it('describes every photograph once', () => {
    const described = new Set<string>();
    for (const [img] of (page() + details()).matchAll(/<img\b[^>]*>/g)) {
      const [, name = ''] = /src="img\/([a-z-]+?)(?:-1440)?\.webp"/.exec(img)!;
      const [, alt] = /alt="([^"]*)"/.exec(img)!;
      if (alt) {
        expect(alt.length, img).toBeGreaterThanOrEqual(20);
        described.add(name);
      }
    }
    // The hand and its front are parts of a picture whose content is told in words.
    expect([...described].sort()).toEqual(['hold', 'table', 'team-table', 'valley-evening', 'valley-morning', 'valley-night']);
    for (const [name, build] of PAGES) {
      expect(build(), name).toContain('On the Stellar test network, with fictional names.');
      expect(build(), name).not.toContain('Testnet demo with');
      expect(build(), name).toContain('The phone and laptop screens are shortened and redrawn from the working app, with values from the recorded run.');
    }
  });

  it('says in every scene, in one line, that the run is recorded', () => {
    const html = page();
    for (const { id, body } of scenes(html)) expect(body.split(`<p class="note">${story.label}</p>`), id).toHaveLength(2);
    expect(page() + details()).not.toContain('AI-generated');
    expect(story.label).toBe('Replay of a real test network run, 23 Dec 2026.');
    const text = words(html);
    for (const value of [story.code, story.programme, receivedOn, `${story.amount} USDC`]) expect(text, value).toContain(value);
    // The run was made at another hour than the picture of its scene, so the drawn phone leaves the hour out.
    expect(text).not.toMatch(/\d:\d\d/);
    // What the drawn screens leave out is told on the details page.
    const more = words(details());
    for (const value of [story.claimHash, story.refused.result, story.allowance, ...story.effects]) expect(more, value).toContain(value);
    for (const { hash } of [story.refused, story.paid]) for (const [name, build] of PAGES) expect(build(), name).toContain(`href="https://stellar.expert/explorer/testnet/tx/${hash}"`);
    // Taken from the record, not typed.
    const source = ['visit.ts', 'page.ts', 'details.ts'].map(read).join('');
    for (const value of [story.code, story.amount, story.programme, story.received, story.claimHash, story.refused.hash.slice(0, 8), story.paid.hash.slice(0, 8), '23 Dec 2026']) {
      expect(source, value).not.toContain(value);
    }
  });

  it('shows the screens of the story in the words of the product', () => {
    const text = words(scenes(page()).map(({ body }) => body).join('\n'));
    const values = { code: story.code, value: story.amount, asset: 'USDC' };
    for (const line of [
      NEED, phoneCopy.readyOffline, phoneCopy.createKey, phoneCopy.accountTitle, fill(phoneCopy.paymentReceived, values), panelCopy.testnet, panelCopy.refLabel, APPROVE,
    ]) expect(text, line).toContain(line);
    const flat = text.replace(/\s+/g, ' ');
    expect(flat).toContain(fill(phoneCopy.showCode, values));
    expect(page()).toContain(`${ASK}<strong>${story.code}</strong>`);
  });

  /** Every line on the screens of a kind, without the values of the run and what the phone itself writes. */
  const drawn = (screen: string) => {
    const html = scenes(page()).map(({ body }) => body).join('\n');
    const lines = [...html.matchAll(new RegExp(`<div class="${screen}">([\\s\\S]*?)</div>\\s*(?=</div>|<div class="s|\\$)`, 'g'))]
      .flatMap(([, body]) => body!.replace(/<svg[\s\S]*?<\/svg>/g, '').replace(/<b>([\d.]+)<\/b>/g, '$1').replace(/<[^>]+>/g, '\n').split('\n')).map((line) => line.trim()).filter(Boolean);
    return [...new Set(lines)].filter((line) => ![PRODUCT_NAME, story.code, story.programme, receivedOn, `${story.amount} USDC`].includes(line));
  };
  it('draws her phone in the words of the recipient page', () => {
    const lines = ['welcome', 'registration', 'account'].flatMap((name) => drawn(`screen ${name}`));
    expect(lines.length).toBeGreaterThanOrEqual(5);
    // The code stands on a line of its own.
    expect(phoneCopy.welcome).toContain(NEED);
    const inProduct = known(phoneCopy, { need: NEED, code: phoneCopy.showCode.split('{code}')[0]!.trim(), received: phoneCopy.paymentReceived.replace('{asset}', 'USDC') });
    expect(lines.filter((line) => !inProduct(line))).toEqual([]);
  });
  it('shows on her phone how far she has come, as the recipient page does: four pieces, the walked ones dark', () => {
    const bodies = scenes(page());
    const walked = (id: string, screen: string) => {
      const body = bodies.find((scene) => scene.id === id)!.body.split(`<div class="screen ${screen}">`)[1]!.split('</div>')[0]!;
      const [, pieces = ''] = /<p class="progress" aria-hidden="true">([\s\S]*?)<\/p>/.exec(body) ?? [];
      return [...pieces.matchAll(/<i( class="walked")?><\/i>/g)].map(([, dark]) => !!dark);
    };
    for (const id of ['evening', 'night']) expect(walked(id, 'welcome'), id).toEqual([true, false, false, false]);
    for (const id of ['evening', 'code', 'table']) expect(walked(id, 'registration'), id).toEqual([true, true, true, false]);
    for (const id of ['evening', 'morning']) expect(walked(id, 'account'), id).toEqual([true, true, true, true]);
  });

  // The app asks this since its three steps. Where it still has the old question there is nothing to compare.
  it.runIf('approveTitle' in panelCopy)('draws the officer’s laptop in the words of the app', () => {
    const lines = drawn('panel');
    expect(lines).toEqual([panelCopy.testnet, (panelCopy as { approveTitle?: string }).approveTitle, panelCopy.refLabel, panelCopy.attest]);
    expect(APPROVED).toBe(panelCopy.attestedTitle);
  });

  it('says where the page comes from and where the balance can be seen', () => {
    // A page from the officer's laptop stays offline (`pageMode`), so only the online page finds the balance by itself.
    expect(pageMode(false, { backedUp: true })).toBe('offline');
    const text = words(details()).replace(/\s+/g, ' ');
    expect(text).toContain('in the field it comes from the officer’s laptop over local Wi-Fi.');
    expect(text).toContain('Once online, a recipient page opened from this site shows the payment by itself.');
    expect(text).toContain(`After the field setup, open it here and choose ${phoneCopy.restore}.`);
    expect(text).not.toContain('the open recipient page shows');
  });

  it('keeps the airplane mode switch on the phone’s own screen, apart from the product', () => {
    const evening = scenes(page())[0]!.body;
    const [home, ...others] = evening.split('<div class="home">')[1]!.split('<div class="screen');
    expect(home).toMatch(/<picture class="wallpaper[\s\S]*role="switch"/);
    expect(home).not.toContain(PRODUCT_NAME);
    expect(others).toHaveLength(3);
    for (const screen of others) expect(screen).not.toMatch(/role="switch"|airplane mode/i);
    // Its bar says what the switch does to the phone.
    expect([...evening.matchAll(/<p class="status (\w+)">[\s\S]*?<span>([^<]+)<\/span>/g)].map(([, kind, says]) => [kind, says])).toEqual([['online', 'Online'], ['offline', 'No internet']]);
  });

  it('works without the script: nothing to press that would do nothing', () => {
    const html = page();
    const without = /<noscript><style>([\s\S]*?)<\/style><\/noscript>/.exec(html)![1]!;
    for (const hidden of ['.home', '.switch', 'button.button', 'button.create', 'button.approve']) expect(without).toContain(hidden);
    expect(html.split('</noscript>')[1]).not.toMatch(/<h[12][^>]*hidden/);
  });

  it('shows the hosted route, costs and scope in the right places', () => {
    const readme = readFileSync(resolve(root, 'README.md'), 'utf8');
    const intro = readme.split('**The gap is on record.**')[0]!;
    const hero = page().split('<header')[1]!.split('</article>')[0]!;
    expect(hero).toContain('<p class="badge">Test network</p>');
    expect(intro).toContain('on Stellar testnet');
    for (const text of [intro, hero]) {
      expect(text).not.toMatch(/no mainnet|no real funds|to be added|MoneyGram/i);
    }
    expect(SITE_URL).toBe('https://www.farfield.cash');
    expect(details()).toContain(SITE_URL);
    expect(intro).toContain(SITE_URL);
    for (const path of ['/org.html', '/recipient.html']) expect(readme).toContain(SITE_URL + path);
    for (const text of [readme, details()]) {
      expect(text).toMatch(/roadmap/i);
      expect(text).toContain('Mocked');
      expect(text).not.toMatch(/each checked on Horizon|were checked on Horizon|Create my aid key|beneficiary number|orbit/i);
    }
    // One current fee in the large figure, the recorded opening's own; the dearer day stands in the explanation with its date.
    const run = JSON.parse(readFileSync(resolve(root, 'src/site/recorded-run.json'), 'utf8')) as { steps: { transactions: { hash: string; label: string }[] }[] };
    const { hash } = run.steps.flatMap(({ transactions }) => transactions).find(({ label }) => label === 'Opening and first payment')!;
    const { transaction } = JSON.parse(readFileSync(resolve(root, `docs/ledger/${hash}.json`), 'utf8')) as { transaction: { fee_charged: string } };
    const now = `≈${(Number(transaction.fee_charged) / 10_000_000).toFixed(2)} XLM`;
    expect(now).toBe('≈0.03 XLM');
    expect(details().match(/<li class="cost"><strong>([^<]+)</)![1]).toBe(now);
    const explained = details().split(`<dt>${now} per new recipient</dt>`)[1]!.split('</dd>')[0]!;
    expect(explained).toMatch(/23 December 2026.*18 December 2026.*≈0\.17 XLM/s);
    expect(details()).toMatch(/≈0\.00\d XLM/);
    expect(readme.split('## Mocked')[1]).toContain('MoneyGram');
    expect(details()).toContain('For wallets');
    expect(details('https://example.org/repo')).toContain('docs/TOKEN-FORMAT.md');
  });

  it('keeps the facts of the README in step with the code and the recorded run', () => {
    const read = (path: string) => readFileSync(resolve(root, path), 'utf8');
    const [readme, guide, development] = [read('README.md'), read('docs/TRYING.md'), read('docs/DEVELOPMENT.md')];
    // One current fee, with what it is in dollars; the older ones stay in the guide.
    expect([...new Set(readme.match(/≈0\.\d+ XLM/g))]).toEqual(['≈0.03 XLM']);
    expect(readme.split('## Who pays')[1]!.split('\n## ')[0]).toMatch(/\$0\.12.*25 December 2026/);
    for (const fee of ['0.27', '0.17', '0.03']) expect(guide).toContain(fee);
    // The button as it is written on the screen.
    const send = fill(panelCopy.farfieldSend, { amount: '37.42' });
    for (const [text, times] of [[readme, 1], [guide, 1]] as const) {
      expect(text.split(`**${send}**`).length - 1).toBe(times);
      expect(text).not.toContain('**Open and pay in one transaction**');
    }
    // The picture of the comparison and the links beside it show the same two transactions.
    const run = JSON.parse(read('src/site/recorded-run.json')) as { steps: { transactions: { hash: string; label: string }[] }[] };
    const shown = run.steps.flatMap(({ transactions }) => transactions).filter(({ label }) => /^(?:Plain payment|Opening and first payment)$/.test(label));
    expect(shown).toHaveLength(2);
    const beside = readme.split('In the recorded run, a [classic payment]')[1]!.replace(/^/, '[classic payment]').split('![Comparison')[0]!;
    const linked = [...beside.matchAll(/\]\[(tx-[^\]]+)\]/g)].map(([, key]) => readme.split(`[${key}]: `)[1]!.split('\n')[0]!.slice(-64));
    expect(linked).toEqual(shown.map(({ hash }) => hash));
    // The hash somebody gets who builds the contract, and the limit the app sets.
    const wasm = read('contracts/disburser/artifacts/disburser.wasm.sha256').slice(0, 64);
    expect(development).toContain(wasm);
    expect(readme).toContain(`\`${wasm.slice(0, 8)}…${wasm.slice(-4)}\``);
    // The 29 openings ran on the contract that is deployed today, and the README says so.
    expect(JSON.parse(read('docs/measurements/batch.json')).wasmSha256).toBe(wasm);
    expect(readme).toMatch(/29 accounts opened in one transaction\]\[tx-batch29\], by this same contract file/);
    // How late the officer may come online.
    const days = /validityDays: (\d+)/.exec(read('src/recipient/registration.ts'))![1];
    expect(readme).toContain(`about ${days} days`);
    expect(OFFICER_DAILY_CAP).toBeLessThanOrEqual(500);
    expect(OFFICER_DAILY_CAP).toBeGreaterThanOrEqual(4 * MAX_OPENINGS_PER_TX);
    expect(readme).toContain(`${OFFICER_DAILY_CAP} openings a day`);
    // The one mainnet number is the sum of the three groups in the measurement.
    const groups = [...read('docs/measurements/mainnet-disbursements.md').matchAll(/^\| [ABC] \|.*\| (\d+) \| (\d+) \(\d+%\) \| (\d+) days \|$/gm)].map((m) => m.slice(1).map(Number));
    const sum = (i: number) => groups.reduce((all, group) => all + group[i]!, 0);
    expect(readme).toContain(`all ${sum(0)} accounts`);
    expect(readme).toContain(`${sum(1)} of them waited more than a day, the longest ${Math.max(...groups.map((group) => group[2]!))} days`);
    expect(read('.gitignore')).not.toMatch(/must not be|CLAUDE|mergen|kanit/i);
  });

  it('keeps the README short, with the two ways and the recipient’s own way on its first screen', () => {
    const readme = readFileSync(resolve(root, 'README.md'), 'utf8');
    expect(Buffer.byteLength(readme)).toBeLessThan(22_000);
    const first = readme.split('**Try it**')[0]!;
    for (const said of ['| **Today** |', '| **Farfield** |', 'travel to a signal', 'backup card']) expect(first, said).toContain(said);
    const at = (text: string) => { expect(readme.split(text), text).toHaveLength(2); return readme.indexOf(text); };
    expect(at('\n## Today vs Farfield\n')).toBeLessThan(at('\n## Who pays\n'));
    expect(readme.split('\n## Who pays\n\n')[1]).toMatch(/^The organisation that runs the programme pays/);
    // The page reaches the phone in one of two ways, and the backup card is needed after only one of them.
    for (const told of [first, readme.split('\n## How it works\n')[1]!.split('\n## ')[0]!]) {
      expect(told).toMatch(/already saved on (?:it|the recipient’s phone|the recipient's phone), or comes from the officer's laptop over local Wi-Fi/);
      expect(told).toMatch(/after a sign-up on the officer's Wi-Fi, they first restore/);
    }
    // What was run in Apple's simulator is called that.
    expect(readme).not.toMatch(/(?:physical|real) iPhone/i);
  });

  it('opens the README with the picture of the product and its film, once', () => {
    const readme = readFileSync(resolve(root, 'README.md'), 'utf8');
    const [, , picture, film] = readme.split('\n\n');
    expect(picture).toMatch(/^\[!\[[^\]]+\]\(docs\/img\/cover\.jpg\)\]\(https:\/\/youtu\.be\/9mXa7Fi93rI\)$/);
    expect(film).toMatch(/^\*\*\[Watch the film\]\(https:\/\/youtu\.be\/9mXa7Fi93rI\)\*\*/);
    for (const once of ['cover.jpg', 'Watch the film']) expect(readme.split(once), once).toHaveLength(2);
  });

  it('shows the phone working offline right above the ways to try it, and says how it was recorded', () => {
    const readme = readFileSync(resolve(root, 'README.md'), 'utf8');
    const above = readme.split('**Try it** on Stellar testnet')[0]!.trimEnd().split('\n\n').slice(-2);
    const [, alt, picture] = /^!\[([^\]]+)\]\(([^)]+\.gif)\)$/.exec(above[0]!)!;
    for (const seen of ['airplane mode', '3991', 'it shows 37.42 USDC']) expect(alt).toContain(seen);
    const film = /\]\((docs\/[^)]+\.mp4)\)/.exec(above[1]!)![1]!;
    for (const file of [picture!, film]) expect(statSync(resolve(root, file)).size, file).toBeLessThan(3_000_000);
    for (const told of [/one take/i, /Android emulator/, /airplane mode/, /blurred/]) expect(above[1]).toMatch(told);
    expect(above[1]).not.toMatch(/(?:physical|real) phone/i);
    // The payment in the picture is on the ledger, and its record is kept like the others.
    const hash = readme.split('[tx-phone]: ')[1]!.split('\n')[0]!.slice(-64);
    expect(above[1]).toContain('][tx-phone]');
    const { transaction } = JSON.parse(readFileSync(resolve(root, `docs/ledger/${hash}.json`), 'utf8')) as { transaction: { successful: boolean } };
    expect(transaction.successful).toBe(true);
    // Neither file is among the pictures that the site's build copies; test/site-offline.test.ts builds it and checks both lists.
    expect(SITE_IMAGES.filter((name) => /phone-offline|\.(?:gif|mp4)$/.test(name))).toEqual([]);
  });

  it('says what a plain payment cannot do, and never that only a contract can open and pay in one transaction', () => {
    const read = (path: string) => readFileSync(resolve(root, path), 'utf8');
    const refused = STEPS.find(({ id }) => id === 'refused')!;
    expect(`${refused.small} ${refused.line}`).toMatch(/^Today, .*separate transaction opens her account first/);
    const readme = read('README.md');
    expect(readme.split('| Use the balance |')[1]!.split('\n\n')[1]).toMatch(/^A plain payment to someone with no account is refused\./);
    // docs/ALTERNATIVES.md shows a classic transaction that opens, trusts and pays. What it fixes at the visit is the difference.
    const isNew = readme.split('**New in 2026:**')[1]!.split('\n')[0]!;
    expect(isNew).toMatch(/classic transaction signed in advance can do all three too, but .*amount.*sequence number.*at the visit/);
    expect(isNew).toMatch(/only the trustline .*separate transactions/);
    expect(isNew).toContain('][tx-batch29]');
    expect(readme).not.toMatch(/nearest alternative|made that possible|because a payment alone is refused|today that takes separate/i);
    for (const path of ['docs/EVIDENCE.md', 'scripts/lib/evidence.ts']) expect(read(path), path).not.toMatch(/so today one transaction opens/);
    // The contract counts instalments for each programme number and does not compare addresses.
    expect(readme).toMatch(/\| One programme number is never paid the same instalment twice \|/);
    // A payment on its own is not called today's way.
    for (const text of [readme, read('docs/TRYING.md'), read('docs/EVIDENCE.md'), words(details()), read('src/site/recorded-run.json')]) {
      expect(text).not.toMatch(/today['’]s path(?: does|: a plain)|today['’]s payment is refused/i);
    }
  });

  it('dates its table of fees by the runs they come from, and ends each step of the practice phone', () => {
    const read = (path: string) => JSON.parse(readFileSync(resolve(root, path), 'utf8')) as { startedAt?: string };
    const text = details();
    const [run, batch] = [read('docs/evidence.json').startedAt!, readFileSync(resolve(root, 'docs/measurements/batch.md'), 'utf8').match(/on (\d{4}-\d\d-\d\d) with/)![1]!];
    const day = (moment: string) => new Date(moment).toLocaleDateString('en-GB', { dateStyle: 'long', timeZone: 'UTC' });
    expect(day(batch).split(' ').slice(1)).toEqual(day(run).split(' ').slice(1));
    expect(text).toContain(`<summary>Fees in the runs of ${day(batch).split(' ')[0]} and ${day(run)}</summary><div class="more"><table class="fees">`);
    expect(text).toContain('<b>Use a practice phone</b>. The recipient page');
  });

  it('says how the laptop’s camera got its picture in the phone’s recording', () => {
    const simulated = readFileSync(resolve(root, 'docs/EVIDENCE.md'), 'utf8').split('## What is simulated')[1]!;
    for (const told of ['phone-offline.mp4', 'camera is software', 'android/film.mjs', 'screenshot of the phone']) expect(simulated).toContain(told);
  });

  it('uses respectful words', () => {
    const text = (page() + details()).toLowerCase();
    for (const word of ['needy', 'poor', 'victim', 'helpless', 'beneficiar', 'handout', 'charity case', 'vulnerable', 'orbit']) {
      expect(text.replace(/https?:\/\/[^"\s]+/g, ''), word).not.toContain(word);
    }
  });

  it('says what works today, each line with its proof, and what comes next in the words of the README', () => {
    const readme = readFileSync(resolve(root, 'README.md'), 'utf8');
    const section = details('https://example.org/farfield').split('id="today"')[1]!.split('</section>')[0]!;
    const [today, next] = section.split('id="roadmap"') as [string, string];
    const lines = [...today.matchAll(/<li>([\s\S]*?)<\/li>/g)].map(([, line]) => line!);
    expect(lines.length).toBeGreaterThan(3);
    expect(lines.length).toBeLessThanOrEqual(6);
    for (const line of lines) {
      const targets = [...line.matchAll(/<a href="([^"]+)"/g)].map(([, href]) => href!);
      expect(targets, line).toHaveLength(1);
      expect(targets[0], line).toMatch(/^(?:recipient|report)\.html$|^https:\/\/stellar\.expert\/explorer\/testnet\/tx\/[0-9a-f]{64}$/);
    }
    expect(words(today)).toContain(`${Object.keys(phoneStrings).length} languages`);
    expect(words(today)).toContain('On the Stellar test network.');
    const { transactions } = JSON.parse(readFileSync(resolve(root, 'docs/evidence.json'), 'utf8'));
    for (const [says, key] of [['Account, trustline', 'opening'], ['29 accounts', 'batch29'], ['Later payments', 'nextTranche'], ['Cash-out payment', 'cashOut']] as const) {
      const line = lines.find((text) => text.includes(says))!;
      expect(line, says).toContain(transactions[key].hash);
      // No bare number: the link says what it opens, and to a screen reader also for which line.
      const what = line.match(/^<span>([^<]+)</)![1]!;
      expect(line).toContain(`>See the transaction<span class="visually-hidden">: ${what}</span></a>`);
      expect(words(line)).not.toMatch(/[0-9a-f]{6}/);
    }
    const roadmap = [...readme.split('## Roadmap\n')[1]!.split('\n## ')[0]!.matchAll(/^- \*\*(.+?)\.\*\* (.+)$/gm)].map(([, title, text]) => [title, text]);
    expect(roadmap).toHaveLength(4);
    expect([...next.matchAll(/<li[^>]*><h3>([^<]+)<\/h3><p>([^<]+)<\/p><\/li>/g)].map(([, title, text]) => [title, text])).toEqual(roadmap);
    // No dates and no promises.
    expect(words(section)).not.toMatch(/coming soon|20\d\d|\bsoon\b/i);
    expect(details().split('class="contents"')[1]!.split('</nav>')[0]).toContain('href="#today"');
  });

  it('links only transactions recorded in the evidence file', () => {
    const evidence = readFileSync(resolve(root, 'docs/EVIDENCE.md'), 'utf8');
    for (const tx of EVIDENCE_TXS) expect(evidence, tx.label).toContain(tx.hash);
  });

  it('renders current transaction links and fees from the published run', () => {
    const { transactions } = JSON.parse(readFileSync(resolve(root, 'docs/evidence.json'), 'utf8'));
    const batch = JSON.parse(readFileSync(resolve(root, 'docs/measurements/batch.json'), 'utf8'));
    const html = details();
    const hashes = [...new Set([...html.matchAll(/\b[a-f0-9]{64}\b/g)].map(([hash]) => hash))];
    const keys = ['opening', 'nextTranche', 'todayFailed', 'todayOpened', 'rejection.a', 'cashOut'];
    expect(hashes.sort()).toEqual([...keys.map((key) => transactions[key].hash), batch.real.hash, story.refused.hash, story.paid.hash].sort());
    expect(html).toContain(transactions.opening.feeStroops.toLocaleString('en-US'));
    for (const name of ['page.ts', 'details.ts', 'visit.ts', 'story.ts']) expect(read(name)).not.toMatch(/[a-f0-9]{64}/);
  });
});
