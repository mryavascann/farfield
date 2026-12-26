/**
 * The built demo site in a real browser, with its real stylesheets: `npm run test:browser`.
 * Horizon and RPC answers are canned and the browser cannot reach any other host.
 */
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { extname, join, normalize, sep } from 'node:path';
import { Keypair } from '@stellar/stellar-sdk/base';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { buildSite } from '../../scripts/build-site';
import { keypairFromMnemonic } from '../../src/core/mnemonic';
import { TESTNET, USDC } from '../../src/core/network';
import { SETUP_STEPS } from '../../src/core/org-setup';
import { encodeRegistrationToken } from '../../src/core/token';
import { signTrustAuthorization } from '../../src/core/trust-auth';
import { STORAGE_KEY, addRegistration, displayUsdc, newOrgState, type OrgState } from '../../src/org/model';
import { copy, fill } from '../../src/org/strings';
import { copy as words } from '../../src/recipient/strings';
import { launch, until, type Browser, type Page } from './chrome';
import { CLOSED_AT, LEDGER, cannedNetwork } from './network';

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.wasm': 'application/wasm', '.webp': 'image/webp',
  '.png': 'image/png', '.webmanifest': 'application/manifest+json',
};
const admin = Keypair.random();
/** Accounts the canned Horizon knows. */
const opened = new Set<string>();
/** An organisation that is already set up; a test may put a fresh ledger in its place. */
const ready = () => cannedNetwork({ admin: admin.publicKey(), open: opened });
let ledger = ready();
let site: string;
let server: Server;
let origin: string;
let browser: Browser;
/** What the service worker's file waits for before it is served. */
let workerFile: Promise<unknown> = Promise.resolve();

beforeAll(async () => {
  site = await mkdtemp(join(tmpdir(), 'farfield-site-'));
  await buildSite(site, { ledger: LEDGER, unixSeconds: Math.floor(Date.now() / 1000) });
  server = createServer((request, response) => {
    const path = normalize(join(site, new URL(request.url!, 'http://localhost').pathname));
    if (request.url === '/blank') return void response.writeHead(200, { 'content-type': TYPES['.html'] }).end();
    void (path.startsWith(site + sep) ? (path.endsWith('sw.js') ? workerFile : Promise.resolve()).then(() => readFile(path)) : Promise.reject(new Error('outside'))).then(
      (body) => response.writeHead(200, { 'content-type': TYPES[extname(path)] ?? 'text/plain' }).end(body),
      () => response.writeHead(404).end(),
    );
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  browser = await launch((request) => ledger(request));
});

afterAll(async () => {
  await browser?.close();
  server?.closeAllConnections();
  server?.close();
  if (site) await rm(site, { recursive: true, force: true });
});

function organisation(): OrgState {
  const secret = () => Keypair.random().secret();
  const state = newOrgState({ admin: admin.secret(), sender: secret(), officer: secret() }, 'salt', new Date().toISOString());
  state.setup = { done: [...SETUP_STEPS], contractId: USDC.sac, txs: {} };
  return state;
}

async function withRegistration(state: OrgState) {
  const recipient = Keypair.random();
  const network = { networkPassphrase: TESTNET.networkPassphrase, usdcSac: USDC.sac };
  const entry = await signTrustAuthorization({ recipient, ...network, nonce: 1n, validUntilLedger: LEDGER + 100_000 });
  const token = encodeRegistrationToken(entry, TESTNET.networkPassphrase);
  return { recipient: recipient.publicKey(), state: addRegistration(state, token, 'paste', new Date().toISOString(), network).state };
}

let panel: Page;

async function openPanel(state: OrgState | null, address = 'org.html'): Promise<void> {
  panel = browser.pages[0]!;
  // A test before may have left another tab in front, and pages rest while nobody sees them.
  await panel.front();
  await panel.goto(`${origin}/blank`);
  await panel.run((key, value) => {
    localStorage.clear();
    sessionStorage.clear();
    localStorage.setItem('farfield/lang', 'en');
    if (value) localStorage.setItem(key, value);
  }, STORAGE_KEY, state && JSON.stringify(state));
  await panel.goto(`${origin}/${address}`);
  await panel.waitText(state ? copy.setupDone : copy.setupStart);
}

/** What the eye sees and the unit tests cannot: hidden elements drawn by a stylesheet, and message boxes without a message. */
function drawnByMistake(): string[] {
  const drawn = (e: Element) => e.getClientRects().length > 0;
  return [
    ...[...document.querySelectorAll('[hidden]')].filter(drawn).map((e) => `hidden but drawn: ${e.className}`),
    ...[...document.querySelectorAll<HTMLElement>('.field-error, .notice.error, [role="alert"]')]
      .filter((e) => drawn(e) && e.offsetHeight > 0 && !e.innerText.trim()).map((e) => `empty box: ${e.className}`),
  ];
}

const PHONE = '.practice-phone iframe';

/** The pointers and the yellow buttons somebody can see, on the page and in the practice phone. */
function whereToPress(phone: string) {
  const inPhone = document.querySelector<HTMLIFrameElement>(phone)?.contentDocument;
  const seen = (page: Document | null | undefined, selector: string) => [...page?.querySelectorAll<HTMLElement>(selector) ?? []]
    .filter((e) => e.getClientRects().length > 0 && !(e as HTMLButtonElement).disabled);
  return {
    pointers: { page: seen(document, '.press-pointer.seen').length, phone: seen(inPhone, '.press-pointer.seen').length },
    main: seen(document, '.primary').map((e) => e.innerText),
  };
}
/** The pointer comes to a button once it has stopped moving; then it is the only one, on the one yellow button. */
async function pressHere(page: number, phone: number, main: string[]): Promise<void> {
  const want = { pointers: { page, phone }, main };
  const now = () => panel.run(whereToPress, PHONE);
  await until(async () => JSON.stringify(await now()) === JSON.stringify(want), JSON.stringify(want)).catch(() => undefined);
  expect(await now()).toEqual(want);
}
const title = () => panel.run(() => document.querySelector('.panel-sheet h2')!.textContent);
const inPhone = () => panel.run((frame) => document.querySelector<HTMLIFrameElement>(frame)?.contentDocument?.body?.innerText ?? '', PHONE);
const phoneShows = (text: string, timeout?: number) => until(async () => (await inPhone()).includes(text), `“${text}” on the practice phone`, timeout);

/**
 * The backup card is written out until its picture is drawn, and the box under it moves up then: tick it when the
 * card has come to rest, and go on. Nobody saves a card sooner than this after “Create my key”, and the page takes a
 * press so soon on the same spot for the second half of a double one.
 */
async function saveCard(page: Page, frame?: string): Promise<void> {
  const box = () => page.run((selector) => {
    const inside = selector ? document.querySelector<HTMLIFrameElement>(selector)?.contentDocument : document;
    const picture = inside?.querySelector<HTMLImageElement>('.backup-card.pictured > img');
    return { drawn: !!picture?.complete && picture.naturalWidth > 0, ticked: !!inside?.querySelector<HTMLInputElement>('.confirm-check input')?.checked };
  }, frame ?? null);
  await until(async () => (await box()).drawn, 'the picture of the backup card, which is there as text');
  await page.wait(700);
  await page.click({ selector: '.confirm-check', ...(frame && { frame }) });
  await until(async () => (await box()).ticked, 'the tick in the box');
  await page.click({ text: words.continue, ...(frame && { frame }) });
}

beforeEach(() => {
  browser.refused.length = 0;
  ledger = ready();
});

it('draws an error box only when there is an error to read', async () => {
  const { state, recipient } = await withRegistration(organisation());
  await openPanel(state);
  expect(await title()).toBe(copy.approveTitle);
  const field = `#ref-${recipient}`;
  expect(await panel.run(drawnByMistake)).toEqual([]);
  await panel.type(field, 'HH-0042');
  expect(await panel.run((id) => document.getElementById(id)!.textContent, `hash-${recipient}`)).toContain('Claim hash');
  expect(await panel.run(drawnByMistake)).toEqual([]);

  await panel.type(field, '');
  await panel.click({ text: copy.attest });
  await panel.waitText('Enter the programme number.');
  const box = await panel.run((id) => document.getElementById(id)!.getBoundingClientRect().height, `ref-${recipient}-error`);
  expect(box).toBeGreaterThan(10);
  expect(await panel.run(drawnByMistake)).toEqual([]);
  expect(panel.errors).toEqual([]);
  expect(browser.refused).toEqual([]);
});

it('begins at the first step for whoever comes from the end of the demo, also when somebody still waits from the last visit', async () => {
  const { state } = await withRegistration(organisation());
  await browser.pages[0]!.goto(`${origin}/index.html`);
  const door = await browser.pages[0]!.run(() => document.querySelector('.door-team')!.getAttribute('href')!);
  await openPanel(state, door);
  expect(await title()).toBe(copy.registerTitle);
  expect(await panel.run(() => document.querySelector('.panel-steps [aria-current="step"]')!.id)).toBe('step-register');
  // The one from before is a step further, and counted there.
  expect(await panel.run(() => document.querySelector('#step-approve')!.textContent)).toContain('1 waiting');
  // The first visit has the start before it, and then the same step.
  await openPanel(null, door);
  expect(await title()).toBe(copy.startTitle.join(' '));
});

/**
 * A screen that has just come takes no press at first. However late a busy machine brings the next press, for the page
 * no more than `ms` have passed: a timer for longer than that waits until it is let go.
 */
async function holdTimers(ms: number): Promise<() => Promise<unknown>> {
  await panel.run((ms) => {
    const [start, stop] = [window.setTimeout, window.clearTimeout] as [(run: TimerHandler, delay?: number) => number, (id?: number) => void];
    const [held, now] = [new Map<number, () => void>(), new Map<number, number>()];
    let holding = true;
    Object.assign(window, {
      setTimeout: (run: TimerHandler, delay = 0) => {
        const id = start(run, delay);
        if (!holding || delay <= ms) return id;
        stop(id);
        held.set(id, () => now.set(id, start(run, delay - ms)));
        return id;
      },
      clearTimeout: (id: number) => {
        held.delete(id);
        stop(now.get(id) ?? id);
      },
      letGo: () => {
        holding = false;
        for (const go of held.values()) go();
        held.clear();
      },
    });
  }, ms);
  return () => panel.run(() => (window as unknown as { letGo(): void }).letGo());
}

it('approves one person per decision, not per double click or held key', async () => {
  let state = organisation();
  const people: string[] = [];
  for (let i = 0; i < 4; i++) {
    const next = await withRegistration(state);
    ({ state } = next);
    people.push(next.recipient);
  }
  await openPanel(state, 'org.html#register');
  const approved = () => panel.run((key) => (JSON.parse(localStorage.getItem(key)!) as OrgState).registrations.filter((r) => r.status === 'attested').length, STORAGE_KEY);
  const inFront = () => panel.run(() => document.querySelector('.person')!.id);
  // Enter held on the step's name opens it, and approves nobody.
  await panel.run((id) => document.getElementById(id)!.focus(), 'step-approve');
  await panel.holdEnter(5);
  expect(await panel.run(() => document.activeElement!.id)).toBe('approve-title');
  expect(await approved()).toBe(0);

  await panel.click({ selector: `#attest-${people[0]}` });
  await until(async () => await approved() === 1, 'the first approval');
  // The next person comes to the front, and their button lands where this one was.
  expect(await inFront()).toBe(`card-${people[1]}`);
  await settled();
  const letGo = await holdTimers(400);
  await panel.doubleClick({ selector: `#attest-${people[1]}` });
  expect(await approved()).toBe(2);
  expect(await inFront()).toBe(`card-${people[2]}`);
  await panel.run((id) => document.getElementById(id)!.focus(), `ref-${people[2]}`);
  await panel.holdEnter(1);
  expect(await approved(), 'a key is held back like a finger').toBe(2);
  await letGo();
  await settled();
  await panel.holdEnter(5);
  expect(await approved()).toBe(3);
  expect(await inFront()).toBe(`card-${people[3]}`);
  expect(await panel.run(() => document.activeElement!.id)).toBe('approve-title');
});

const people = () => panel.run((key) => {
  const org = JSON.parse(localStorage.getItem(key)!) as OrgState;
  return { status: org.registrations.map((r) => r.status), payments: org.registrations.reduce((sum, r) => sum + r.payments.length, 0), pending: !!org.pending };
}, STORAGE_KEY);
/** A screen that has just come takes no press at first. */
const settled = () => until(() => panel.run(() => !document.querySelector('.settling')), 'the screen to take a press');

describe('the second tap of a double tap', () => {
  const middle = (selector: string) => panel.run((s) => {
    const node = document.querySelector(s)!;
    // Where somebody finds it: the page is only scrolled when the button is not in the window.
    node.scrollIntoView({ block: 'nearest', behavior: 'instant' });
    const box = node.getBoundingClientRect();
    return { x: box.left + box.width / 2, y: box.top + box.height / 2 };
  }, selector);
  const tap = async (at: { x: number; y: number }) => {
    await panel.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [at] });
    await panel.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  };
  /** Two real taps on one spot. Slower than a double click, which the browser itself counts as one. */
  const tapTwice = async (selector: string) => {
    const at = await middle(selector);
    const letGo = await holdTimers(400);
    await tap(at);
    await panel.wait(400);
    await tap(at);
    await letGo();
  };
  /** The same press again 400 ms after `next` came, whatever lies where; a key on a button makes such a click as well. */
  const pressAgainOn = (next: string) => panel.run((selector) => {
    const watch = window as unknown as { pressed: number };
    watch.pressed = 0;
    const seen = new MutationObserver(() => {
      if (!document.querySelector(selector)) return;
      seen.disconnect();
      setTimeout(() => {
        document.querySelector<HTMLElement>(selector)!.click();
        watch.pressed++;
      }, 400);
    });
    seen.observe(document.body, { childList: true, subtree: true });
  }, next);
  const pressed = () => until(() => panel.run(() => (window as unknown as { pressed: number }).pressed === 1), 'the second press');

  beforeEach(async () => {
    await openPanel(null);
    await panel.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 1 });
  });
  afterEach(async () => {
    await panel.send('Emulation.clearDeviceMetricsOverride');
    await panel.send('Emulation.setTouchEmulationEnabled', { enabled: false });
  });
  const size = (width: number, height: number) => panel.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: width < 700 });

  it.each([[390, 844], [768, 1024], [1440, 810]])('approves one person and pays nobody (%i×%i)', async (width, height) => {
    await size(width, height);
    const { state, recipient } = await withRegistration(organisation());
    await openPanel(state);
    await until(() => panel.run((id) => document.getElementById(id)?.getClientRects().length, `attest-${recipient}`), 'Approve');
    await tapTwice(`#attest-${recipient}`);
    expect(await title()).toBe(copy.payTitle.one);
    await panel.wait(1_000);
    expect(await people()).toEqual({ status: ['attested'], payments: 0, pending: false });
    // The next press counts again.
    await tap(await middle('#send-selected'));
    await until(async () => await title() === copy.paidTitle, 'the payment');
    expect((await people()).payments).toBe(1);
  });

  it('does not approve the next person unseen', async () => {
    await size(390, 844);
    const one = await withRegistration(organisation());
    const two = await withRegistration(one.state);
    await openPanel(two.state);
    await until(() => panel.run((id) => document.getElementById(id)?.getClientRects().length, `attest-${one.recipient}`), 'Approve');
    await tapTwice(`#attest-${one.recipient}`);
    await panel.wait(1_000);
    expect((await people()).status).toEqual(['attested', 'received']);
    expect(await panel.run(() => document.querySelector('.person')!.id)).toBe(`card-${two.recipient}`);
  });

  it.each([[copy.nextTranche, '[id^="pay-G"]'], [copy.nextPerson, '#next-person']])('does not press “%s” as “Paid” comes', async (_name, next) => {
    await openPanel((await withRegistration(organisation())).state);
    await panel.click({ text: copy.attest });
    await pressAgainOn(next);
    await panel.click({ selector: '#send-selected' });
    await pressed();
    await panel.wait(300);
    expect(await title()).toBe(copy.paidTitle);
    expect(await people()).toEqual({ status: ['paid'], payments: 1, pending: false });
  });

  it('approves nobody as a registration comes in', async () => {
    await openPanel(organisation());
    const { token } = (await withRegistration(organisation())).state.registrations[0]!;
    await pressAgainOn('[id^="attest-"]');
    await panel.click({ selector: '#register-details > summary' });
    await panel.type('#paste-token', token);
    await panel.click({ text: copy.pasteAdd });
    await pressed();
    expect(await title()).toBe(copy.approveTitle);
    expect((await people()).status).toEqual(['received']);
  });

  it('lets somebody who came by the steps at the top press at once', async () => {
    const { state } = await withRegistration(organisation());
    await openPanel(state);
    await panel.click({ text: copy.attest });
    await panel.click({ selector: '#step-approve' });
    await panel.run(() => {
      document.getElementById('step-pay')!.click();
      document.getElementById('send-selected')!.click();
    });
    await until(async () => await title() === copy.paidTitle, 'the payment');
  });
});

it('leads one person with two tabs from the registration to the comparison, and the money appears by itself', async () => {
  await openPanel(organisation());
  expect(await title()).toBe(copy.registerTitle);
  await pressHere(1, 0, [copy.practiceOpen]);
  await panel.click({ selector: '#register-details > summary' });
  await panel.click({ text: copy.openRecipient });
  const recipient = await browser.page('/recipient.html');
  await recipient.click({ text: words.createKey });
  await until(() => recipient.run(() => !!document.querySelector('.backup-card')), 'the backup card: the press on “Create my key” did nothing');
  await saveCard(recipient);
  await recipient.click({ text: words.sendToPanel });
  await recipient.waitText('The organisation panel has your registration');
  await recipient.waitText(words.registerAnother);
  await recipient.waitText(words.readyOffline);
  expect(await recipient.run(drawnByMistake)).toEqual([]);
  const { recipient: address, code } = await recipient.run(() => ({
    recipient: (JSON.parse(localStorage.getItem('farfield/v1')!) as { recipient: string }).recipient,
    code: document.querySelector<HTMLElement>('.address-code')?.innerText ?? '',
  }));

  // The panel went on by itself, to the code that is on their phone.
  await panel.front();
  await until(async () => await title() === copy.approveTitle, 'the step after registering');
  expect(await panel.run(() => document.querySelector<HTMLElement>('.ask-code')!.innerText)).toBe(code.match(/\d{4}/)?.[0] ?? code);
  expect(await panel.run((id) => (document.getElementById(id) as HTMLInputElement).value, `ref-${address}`)).toBe('HH-0001');
  expect(await panel.run(drawnByMistake)).toEqual([]);
  await pressHere(1, 0, [copy.attest]);
  await panel.click({ text: copy.attest });

  await until(async () => await title() === copy.payTitle.one, 'the step after approving');
  expect(await panel.run(() => document.activeElement!.id)).toBe('pay-title');
  await pressHere(1, 0, [fill(copy.paySelected, { total: '37.42' })]);
  await panel.click({ text: copy.compareLink });
  await panel.waitText(copy.todaySend);
  expect(await title()).toBe(copy.compareTitle);
  const enabled = (id: string) => panel.run((name) => (document.getElementById(name) as HTMLButtonElement | null)?.disabled === false, id);
  await until(() => enabled('compare-today'), 'the plain payment');
  expect(await enabled('compare-farfield')).toBe(false);
  expect(await panel.run(drawnByMistake)).toEqual([]);

  const focused = () => recipient.run(() => document.activeElement?.textContent);
  await recipient.run((label) => {
    const refresh = [...document.querySelectorAll('button')].find((b) => b.textContent === label)!;
    refresh.focus();
    scrollTo(0, document.body.scrollHeight);
  }, words.refresh);
  opened.add(address);
  await recipient.front();
  await recipient.waitText('37.42 USDC');
  expect(await recipient.run(() => document.querySelector('.account-balance')!.getBoundingClientRect().top), 'the balance is in view').toBeGreaterThan(0);
  expect(await recipient.run(() => scrollY)).toBe(0);
  expect(await focused()).toBe(words.refresh);
  expect(await recipient.text()).not.toContain('FF1.');

  const saved = (key: string) => recipient.run((name) => localStorage.getItem(name), key);
  const first = await saved('farfield/v1');
  await recipient.click({ text: words.registerAnother });
  await recipient.click({ text: words.createKey });
  await recipient.waitText(words.backupInstruction);
  await recipient.goto(`${origin}/recipient.html?again`);
  await recipient.waitText(words.backupInstruction);
  expect(await saved('farfield/v1')).toBe(first);
  await recipient.click({ text: words.firstPerson });
  await recipient.waitText('37.42 USDC');
  await recipient.waitText(words.secondPerson);
  expect(await saved('farfield/v1')).toBe(first);
  expect([...panel.errors, ...recipient.errors, ...browser.refused]).toEqual([]);
});

it('takes a first visitor from Start to a paid person in one tab, with the practice phone', async () => {
  let closing = false;
  ledger = cannedNetwork({ closing: () => closing });
  await openPanel(null);
  await pressHere(1, 0, [copy.setupStart]);
  // Between two of these looks, too, there is never a second pointer.
  await panel.run((phone) => {
    const watch = window as unknown as { most: number };
    watch.most = 0;
    setInterval(() => {
      const inside = document.querySelector<HTMLIFrameElement>(phone)?.contentDocument;
      const seen = [document, inside].flatMap((page) => [...page?.querySelectorAll('.press-pointer.seen') ?? []]).filter((e) => e.getClientRects().length > 0);
      watch.most = Math.max(watch.most, seen.length);
    }, 30);
  }, PHONE);
  const before = panel.clicks;
  await panel.click({ text: copy.setupStart });

  // The setup waits for the ledger, and nobody waits for the setup.
  await until(() => panel.run(() => document.querySelector<HTMLImageElement>('.phone-qr')?.naturalWidth), 'the QR code');
  expect(await panel.run(() => document.querySelector<HTMLElement>('#setup .loading')!.innerText)).toMatch(/Setting up… about \d+ s left\./);
  await pressHere(1, 0, [copy.practiceOpen]);
  await panel.click({ text: copy.practiceOpen });

  // Now the phone is the one thing to press, and it shows where.
  await phoneShows(words.createKey);
  await pressHere(0, 1, []);
  await panel.click({ text: words.createKey, frame: PHONE });
  await phoneShows(words.backupTitle);
  await saveCard(panel, PHONE);
  await panel.click({ text: words.sendToPanel, frame: PHONE });

  // Their code is on both screens. The signature waits for the contract; the page says how long.
  await until(async () => await title() === copy.approveTitle, 'the step after registering');
  const code = await panel.run(() => document.querySelector<HTMLElement>('.ask-code')!.innerText);
  await phoneShows(code);
  await pressHere(0, 0, []);
  expect(await panel.text()).toContain(copy.opensItself);
  closing = true;
  await pressHere(1, 0, [copy.attest]);
  await panel.click({ text: copy.attest });

  const pay = fill(copy.paySelected, { total: '37.42' });
  await pressHere(1, 0, [pay]);
  await panel.click({ text: pay });
  await until(async () => await title() === copy.paidTitle, 'the payment');
  expect(panel.clicks - before, 'presses from the first visit to the first payment').toBe(8);
  expect(await panel.run(() => document.querySelector<HTMLElement>('.paid-done')!.innerText)).toContain('37.42 USDC');
  await phoneShows('37.42 USDC');
  await panel.waitText(copy.nextPerson);
  await pressHere(1, 0, [copy.nextPerson]);

  // The next payment needs nothing from them.
  const recipient = await panel.run((key) => (JSON.parse(localStorage.getItem(key)!) as OrgState).registrations[0]!.recipient, STORAGE_KEY);
  await panel.type(`#tranche-${recipient}`, '5');
  await panel.click({ selector: `#pay-${recipient}` });
  await panel.waitText(fill(copy.trancheSent, { tranche: '2', amount: displayUsdc(50_000_000n) }));
  await phoneShows('42.42 USDC');

  // Its screen goes on under the edge of the phone, and says so until the end is reached. The top strip stays free.
  const edge = () => panel.run((selector) => {
    const inside = document.querySelector<HTMLIFrameElement>(selector)!.contentDocument!;
    const style = (part: string) => inside.defaultView!.getComputedStyle(inside.body, part);
    return { more: inside.documentElement.classList.contains('more'), strip: style('::before').position, press: style('::after').pointerEvents };
  }, PHONE);
  expect(await edge()).toEqual({ more: true, strip: 'fixed', press: 'none' });
  await panel.run((selector) => { document.querySelector<HTMLIFrameElement>(selector)!.contentWindow!.scrollTo(0, 1e5); }, PHONE);
  await until(async () => !(await edge()).more, 'the end of the phone’s screen');

  // And the phone is there for the next person.
  await panel.click({ text: copy.nextPerson });
  await phoneShows(words.createKey);
  // Once it is put away, their own phones come first.
  await panel.click({ text: copy.practiceClose });
  await pressHere(1, 0, [copy.scan]);
  expect(await panel.run(() => (window as unknown as { most: number }).most)).toBe(1);
  expect([...panel.errors, ...browser.refused]).toEqual([]);
});

it('does not open the secret words with the second press on “Create my key”, and opens them with a later one', async () => {
  const card = () => panel.run((phone) => {
    const inside = document.querySelector<HTMLIFrameElement>(phone)!.contentDocument!;
    return { there: !!inside.querySelector('.backup-card'), large: !!inside.querySelector('dialog') };
  }, PHONE);
  // Two clicks of a mouse, which the browser counts, and two taps of a finger, which some browsers do not.
  for (const counted of [true, false]) {
    await openPanel(organisation());
    await panel.click({ text: copy.practiceOpen });
    await phoneShows(words.createKey);
    const spot = await panel.run((phone, text) => {
      const frame = document.querySelector<HTMLIFrameElement>(phone)!;
      const around = frame.getBoundingClientRect();
      const box = [...frame.contentDocument!.querySelectorAll('button')].find((b) => b.innerText.trim() === text)!.getBoundingClientRect();
      return { x: around.left + frame.clientLeft + box.left + box.width / 2, y: around.top + frame.clientTop + box.top + box.height / 2 };
    }, PHONE, words.createKey);
    if (counted) await panel.press(spot, 2);
    else await Promise.all([panel.press(spot), panel.press(spot)]);
    await until(async () => (await card()).there, 'the backup card');
    expect(await panel.run((phone, at) => {
      const frame = document.querySelector<HTMLIFrameElement>(phone)!;
      const around = frame.getBoundingClientRect();
      const box = frame.contentDocument!.querySelector('.backup-card')!.getBoundingClientRect();
      const y = at.y - around.top - frame.clientTop;
      return box.top < y && y < box.bottom;
    }, PHONE, spot), 'the card lies where the button was').toBe(true);
    await panel.wait(300);
    expect((await card()).large, counted ? 'two clicks' : 'two taps').toBe(false);
    await panel.wait(700);
    await panel.click({ selector: '.backup-card', frame: PHONE });
    await until(async () => (await card()).large, 'the card to open by a press of its own');
  }
});

it('does not tick “I saved my backup” with the second press on “Create my key”', async () => {
  await openPanel(organisation());
  // In a window of this height the box comes to lie where the button was.
  await panel.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  try {
    await panel.click({ text: copy.practiceOpen });
    await phoneShows(words.createKey);
    await panel.doubleClick({ text: words.createKey, frame: PHONE });
    await phoneShows(words.backupTitle);
    await panel.wait(300);
    expect(await panel.run((phone) => document.querySelector<HTMLIFrameElement>(phone)!.contentDocument!.querySelector<HTMLInputElement>('.confirm-check input')!.checked, PHONE)).toBe(false);
    await saveCard(panel, PHONE);
    await phoneShows(words.sendToPanel);
  } finally {
    await panel.send('Emulation.clearDeviceMetricsOverride');
  }
});

it('takes the pointer away while the menu is open over it', async () => {
  await openPanel(organisation());
  await pressHere(1, 0, [copy.practiceOpen]);
  await panel.click({ selector: '#menu > summary' });
  await pressHere(0, 0, [copy.practiceOpen]);
  await panel.click({ selector: '#menu > summary' });
  await pressHere(1, 0, [copy.practiceOpen]);
});

it('starts the practice phone again when its code is refused, with one thing to read and one to press', async () => {
  await openPanel(organisation());
  await panel.click({ text: copy.practiceOpen });
  const signUp = async () => {
    await phoneShows(words.createKey);
    await pressHere(0, 1, []);
    await panel.click({ text: words.createKey, frame: PHONE });
    await saveCard(panel, PHONE);
    await panel.click({ text: words.sendToPanel, frame: PHONE });
    await until(async () => await title() === copy.approveTitle, 'the step after registering');
    return panel.run(() => document.querySelector<HTMLElement>('.ask-code')!.innerText);
  };
  const refused = await signUp();
  await pressHere(1, 0, [copy.attest]);
  await panel.click({ text: copy.wrongCode });
  await until(async () => await title() === copy.practiceTitle, 'the phone to use');
  const text = await panel.text();
  expect(text).toContain(fill(copy.wrongCodePractice, { code: refused }));
  expect(text).not.toContain(copy.practiceDone);
  expect(text.split(refused)).toHaveLength(2);
  expect(await panel.run(() => document.querySelector('#step-approve')!.textContent)).not.toContain('waiting');
  // The phone has a new person, and only that one can be approved.
  await signUp();
  const saved = await panel.run((key) => (JSON.parse(localStorage.getItem(key)!) as OrgState).registrations.map((r) => r.status), STORAGE_KEY);
  expect(saved).toEqual(['received']);
  expect(panel.errors).toEqual([]);
});

it('goes from the practice phone to a real one, and lets the backup card be read large in between', async () => {
  await openPanel(organisation());
  await panel.click({ text: copy.practiceOpen });
  await phoneShows(words.createKey);
  await panel.click({ text: words.createKey, frame: PHONE });
  await phoneShows(words.backupTitle);

  const large = () => panel.run((selector) => {
    const frame = document.querySelector<HTMLIFrameElement>(selector)!;
    const inside = frame.contentDocument!;
    const box = inside.querySelector('dialog')?.getBoundingClientRect();
    return box && { fills: [box.left, box.top, box.width - frame.clientWidth, box.height - frame.clientHeight].map(Math.round), beside: document.querySelector('.panel-sheet h2')!.textContent };
  }, PHONE);
  // The button is in view, so nothing has to say that the screen goes on; also in a language with longer words.
  const inView = (language: string) => panel.run((selector, code) => {
    const inside = document.querySelector<HTMLIFrameElement>(selector)!.contentDocument!;
    const list = inside.querySelector<HTMLSelectElement>('.language-selector select, select.language-selector')!;
    if (list.value !== code) {
      list.value = code;
      list.dispatchEvent(new Event('change', { bubbles: true }));
    }
    const page = inside.documentElement;
    return page.lang === code && !page.classList.contains('more') && inside.querySelector('.primary')!.getBoundingClientRect().bottom <= page.clientHeight + 1;
  }, PHONE, language);
  await panel.send('Emulation.setDeviceMetricsOverride', { width: 1366, height: 650, deviceScaleFactor: 1, mobile: false });
  for (const language of ['ru', 'tr', 'en']) await until(() => inView(language), `the button in view (${language})`);
  await panel.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 810, deviceScaleFactor: 1, mobile: false });
  await phoneShows(words.backupTitle);

  const address = await panel.run(() => location.href);
  await panel.click({ selector: '.backup-card .larger', frame: PHONE });
  expect(await large(), 'inside the phone, over all of its screen').toEqual({ fills: [0, 0, 0, 0], beside: copy.practiceTitle });
  await panel.run(() => history.back());
  await until(async () => !await large(), 'the way back to close the card');
  expect(await panel.run(() => location.href), 'the panel stays').toBe(address);
  await panel.click({ selector: '.backup-card .larger', frame: PHONE });
  await panel.click({ selector: 'dialog button', frame: PHONE });
  await until(async () => !await large(), 'the card to close');
  await phoneShows(words.backupTitle);

  await saveCard(panel, PHONE);
  await panel.click({ text: words.sendToPanel, frame: PHONE });
  await panel.click({ text: copy.attest });
  await panel.click({ text: fill(copy.paySelected, { total: '37.42' }) });
  await until(async () => await title() === copy.paidTitle, 'the payment');
  await panel.waitText(copy.appItself);
  await panel.click({ text: copy.realPhone });
  await until(async () => await title() === copy.registerTitle, 'the code for a real phone');
  expect(await panel.run((selector) => !!document.querySelector<HTMLElement>(selector)?.offsetParent, PHONE), 'the practice phone is away').toBe(false);
  await until(() => panel.run(() => document.querySelector<HTMLImageElement>('.phone-qr')?.naturalWidth), 'the QR code');
  await pressHere(1, 0, [copy.scan]);
  expect([...panel.errors, ...browser.refused]).toEqual([]);
});

it.each(['no-preference', 'reduce'])('moves the practice phone from the middle to the side without starting its page over (motion: %s)', async (motion) => {
  await openPanel(organisation());
  await panel.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 810, deviceScaleFactor: 1, mobile: false });
  await panel.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: motion }] });
  try {
    await panel.click({ text: copy.practiceOpen });
    await phoneShows(words.createKey);
    await panel.click({ text: words.createKey, frame: PHONE });
    await phoneShows(words.backupTitle);
    await saveCard(panel, PHONE);
    await phoneShows(words.sendToPanel);
    // Something only the page that is open now knows, and every place the phone is seen at.
    await panel.run((selector) => {
      const frame = document.querySelector<HTMLIFrameElement>(selector)!;
      const watch = { frame, loads: 0, seen: [] as string[], ways: [] as { ms: unknown; from: string; to: string }[] };
      Object.assign(window, { watch });
      Object.assign(frame.contentWindow!, { kept: 'in memory' });
      frame.addEventListener('load', () => { watch.loads++; });
      frame.addEventListener('transitionrun', ({ propertyName }) => {
        const way = frame.getAnimations().find((one) => propertyName === 'width' && (one as CSSTransition).transitionProperty === propertyName);
        const [from, to] = way ? (way.effect as KeyframeEffect).getKeyframes() : [];
        if (way) watch.ways.push({ ms: way.effect!.getTiming().duration, from: String(from!.width), to: String(to!.width) });
      });
      const look = () => {
        const { left, width } = frame.getBoundingClientRect();
        const at = `${Math.round(left)} ${Math.round(width)}`;
        if (watch.seen[watch.seen.length - 1] !== at) watch.seen.push(at);
        requestAnimationFrame(look);
      };
      look();
    }, PHONE);
    const now = () => panel.run((selector) => {
      const { watch } = window as unknown as { watch: { frame: HTMLIFrameElement; loads: number; seen: string[]; ways: { ms: unknown; from: string; to: string }[] } };
      return {
        same: document.querySelector(selector) === watch.frame, loads: watch.loads, kept: (watch.frame.contentWindow as unknown as { kept?: string }).kept,
        places: watch.seen.length, ways: watch.ways, width: watch.frame.offsetWidth, middle: watch.frame.getBoundingClientRect().left + watch.frame.offsetWidth / 2,
      };
    }, PHONE);
    const large = await now();
    expect(large.width).toBeGreaterThanOrEqual(420);
    expect(Math.abs(large.middle - 720)).toBeLessThan(20);

    await panel.click({ text: words.sendToPanel, frame: PHONE });
    await until(async () => await title() === copy.approveTitle, 'the step after registering');
    await until(async () => (await now()).width === 372, 'the phone in its column');
    const small = await now();
    expect(small).toMatchObject({ same: true, loads: 0, kept: 'in memory' });
    expect(small.middle).toBeGreaterThan(1100);
    if (motion === 'reduce') expect([small.places, small.ways], 'one step').toEqual([2, []]);
    else {
      expect(small.ways, 'a way between').toEqual([{ ms: 500, from: expect.any(String), to: '372px' }]);
      expect(Math.round(parseFloat(small.ways[0]!.from))).toBe(large.width);
    }
    await phoneShows(await panel.run(() => document.querySelector<HTMLElement>('.ask-code')!.innerText));
    await pressHere(1, 0, [copy.attest]);
    expect([...panel.errors, ...browser.refused]).toEqual([]);
  } finally {
    await panel.send('Emulation.clearDeviceMetricsOverride');
    await panel.send('Emulation.setEmulatedMedia', { features: [] });
  }
});

it('keeps a press that the page is redrawn under while the setup goes on', async () => {
  let closing = false;
  ledger = cannedNetwork({ closing: () => closing });
  await openPanel(null);
  await panel.click({ text: copy.setupStart });
  await until(() => panel.run(() => document.querySelector<HTMLImageElement>('.phone-qr')?.naturalWidth), 'the QR code');
  const at = await panel.run((id) => {
    const box = document.getElementById(id)!.getBoundingClientRect();
    return { x: box.left + box.width / 2, y: box.top + box.height / 2 };
  }, 'practice-open');
  const mouse = (type: string) => panel.send('Input.dispatchMouseEvent', { type, ...at, button: 'left', clickCount: 1 });
  const line = () => panel.run(() => document.querySelector<HTMLElement>('#setup .loading')?.innerText);
  await settled();
  const before = await line();
  await mouse('mousePressed');
  closing = true;
  await until(() => panel.run((key) => (JSON.parse(localStorage.getItem(key)!) as OrgState).setup.done.length === 7, STORAGE_KEY), 'the end of the setup');
  expect(await line()).toBe(before);
  await mouse('mouseReleased');
  await until(() => panel.run((phone) => !!document.querySelector(phone), PHONE), 'the practice phone');
  // What waited for the finger is drawn now.
  await panel.waitText(copy.setupDone);
  expect(panel.errors).toEqual([]);
});

it('keeps the first press on the phone’s page when the page becomes ready for offline use under it', async () => {
  await openPanel(null);
  // The page as on a first visit: no worker of an earlier test.
  await panel.send('Storage.clearDataForOrigin', { origin, storageTypes: 'service_workers,cache_storage' });
  let arrive = () => {};
  workerFile = new Promise<void>((resolve) => { arrive = resolve; });
  await panel.goto(`${origin}/recipient.html`);
  await panel.waitText(words.createKey);
  const at = await panel.run((text) => {
    const button = [...document.querySelectorAll('button')].find((one) => one.innerText.trim() === text)!;
    button.id = 'the-first-one';
    button.scrollIntoView({ block: 'center', behavior: 'instant' });
    const box = button.getBoundingClientRect();
    return { x: box.left + box.width / 2, y: box.top + box.height / 2 };
  }, words.createKey);
  const mouse = (type: string) => panel.send('Input.dispatchMouseEvent', { type, ...at, button: 'left', clickCount: 1 });
  await mouse('mousePressed');
  arrive();
  await until(() => panel.run(async () => !!(await navigator.serviceWorker.getRegistration())?.active), 'the page saved for offline use');
  // Time enough for the page to be drawn again.
  await panel.wait(1500);
  expect(await panel.run(() => !!document.getElementById('the-first-one'))).toBe(true);
  await mouse('mouseReleased');
  await until(() => panel.run(() => !!document.querySelector('.backup-card')), 'the backup card after the press');
  expect(panel.errors).toEqual([]);
});

it('shows on the test ledger why a plain payment fails, and pays the same person in one transaction', async () => {
  const { state, recipient } = await withRegistration(organisation());
  await openPanel(state);
  await panel.click({ text: copy.attest });
  await panel.click({ text: copy.compareLink });
  await panel.click({ text: copy.todaySend });
  await panel.waitText('op_no_destination');
  await pressHere(1, 0, [fill(copy.farfieldSend, { amount: '37.42' })]);
  await panel.click({ selector: '#compare-farfield' });
  await panel.waitText(copy.effectSummary);
  expect(await panel.run(drawnByMistake)).toEqual([]);
  expect(opened.has(recipient)).toBe(true);
  expect([...panel.errors, ...browser.refused]).toEqual([]);
});

it('gives the organisation its payments as a file, a line for each, under the ways to pay again', async () => {
  const { state, recipient } = await withRegistration(organisation());
  await openPanel(state);
  await panel.type(`#ref-${recipient}`, 'HH-0042');
  await panel.click({ text: copy.attest });
  await panel.waitText(fill(copy.paySelected, { total: '37.42' }));
  expect(await panel.text()).not.toContain(copy.exportPayments);
  await panel.click({ selector: '#send-selected' });
  await panel.waitText(copy.exportPayments);
  await panel.click({ selector: `#pay-${recipient}` });
  await panel.waitText(fill(copy.trancheSent, { tranche: 2, amount: '37.42' }));
  // The yellow button stays the one for the next person.
  expect((await panel.run(whereToPress, PHONE)).main).toEqual([copy.nextPerson]);

  const downloads = await mkdtemp(join(tmpdir(), 'farfield-downloads-'));
  try {
    await panel.send('Page.setDownloadBehavior', { behavior: 'allow', downloadPath: downloads });
    await panel.click({ selector: '#export-payments' });
    await panel.waitText(fill(copy.exportDone.other, { count: 2 }));
    expect(await panel.run(() => document.activeElement?.id)).toBe('export-payments');
    const name = await until(async () => (await readdir(downloads)).find((file) => file.endsWith('.csv')), 'the file');
    expect(name).toMatch(/^farfield-payments-\d{4}-\d\d-\d\d\.csv$/);
    const lines = (await readFile(join(downloads, name), 'utf8')).trim().split('\r\n').slice(1);
    expect(lines).toHaveLength(2);
    for (const [index, line] of lines.entries()) {
      expect(line).toMatch(new RegExp(`^HH-0042,${recipient},37\\.4200000,USDC,${USDC.issuer},[0-9a-f]{64},SUCCESS,${index + 1},${CLOSED_AT}$`));
    }
  } finally {
    await rm(downloads, { recursive: true, force: true });
  }
  expect([...panel.errors, ...browser.refused]).toEqual([]);
});

it('pays two people again with one transaction, however often the button is pressed', async () => {
  let { state } = await withRegistration(organisation());
  ({ state } = await withRegistration(state));
  await openPanel(state);
  for (const next of [copy.approveTitle, copy.payTitle.other]) {
    await panel.click({ text: copy.attest });
    await until(async () => await title() === next, next);
    await settled();
  }
  await panel.click({ selector: '#send-selected' });
  await until(async () => await title() === copy.paidTitle && !(await people()).pending, 'the first payments');
  await settled();
  const button = () => panel.run(() => { const b = document.querySelector<HTMLButtonElement>('#pay-chosen')!; return { text: b.innerText, off: b.disabled }; });
  await until(() => panel.run(() => !document.querySelector<HTMLInputElement>('#again-all')!.disabled), 'the panel to be free again');
  expect(await button()).toEqual({ text: copy.payChosenNone, off: true });
  await panel.click({ selector: '#again-all' });
  expect(await button()).toEqual({ text: fill(copy.payChosen.other, { count: 2, total: '74.84' }), off: false });
  await panel.doubleClick({ selector: '#pay-chosen' });
  await until(async () => (await people()).payments === 4 && !(await people()).pending, 'both second payments');
  const hashes = await panel.run((key) => (JSON.parse(localStorage.getItem(key)!) as OrgState).registrations.map((r) => r.payments.map((x) => x.hash)), STORAGE_KEY);
  expect(hashes[0], 'both in the same two transactions').toEqual(hashes[1]);
  expect(new Set(hashes[0]).size).toBe(2);
  await panel.waitText('Transaction 1 of 1: 2 people paid again');
  expect(await button()).toEqual({ text: copy.payChosenNone, off: true });
  expect(await panel.run(drawnByMistake)).toEqual([]);
});

it('never writes over a key that another tab saved in the meantime', async () => {
  const tab = browser.pages[0]!;
  await tab.goto(`${origin}/blank`);
  await tab.run(() => { localStorage.clear(); localStorage.setItem('farfield/lang', 'en'); });
  await tab.goto(`${origin}/recipient.html?stale`);
  await tab.waitText(words.onlineWelcome);
  const words12 = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';
  const record = JSON.stringify({ mnemonic: words12, recipient: keypairFromMnemonic(words12).publicKey(), backedUp: true });
  // What a second tab does after this page was drawn.
  await tab.run((value) => localStorage.setItem('farfield/v1', value), record);
  await tab.click({ text: words.createKey });
  await tab.waitText(words.accountTitle);
  expect(await tab.run(() => (JSON.parse(localStorage.getItem('farfield/v1')!) as { mnemonic: string }).mnemonic)).toBe(words12);
});

it('sets an organisation up and pays once although the first answer to every request is lost', async () => {
  const taken: string[] = [];
  const canned = cannedNetwork({ taken });
  const asked = new Map<string, number>();
  ledger = (request) => {
    // The request arrived and did its work. Only its answer is lost.
    const reply = canned(request);
    const what = `${request.method} ${request.url} ${request.body?.replace(/"id":\d+/, '') ?? ''}`;
    asked.set(what, (asked.get(what) ?? 0) + 1);
    return asked.get(what) === 1 ? undefined : reply;
  };
  await openPanel(null);
  await panel.click({ selector: '#setup-start' });
  await panel.waitText(copy.setupDone, 180_000);
  await panel.click({ selector: '#practice-open' });
  await phoneShows(words.createKey);
  await panel.click({ text: words.createKey, frame: PHONE });
  await phoneShows(words.backupTitle);
  await saveCard(panel, PHONE);
  await phoneShows(words.sendToPanel);
  await panel.click({ text: words.sendToPanel, frame: PHONE });
  await panel.waitText(copy.approveTitle);
  await settled();
  await panel.click({ text: copy.attest });
  await until(() => panel.run(() => !!document.querySelector('#send-selected:not(:disabled)')), 'the payment button');
  await settled();
  await panel.click({ selector: '#send-selected' });
  await panel.waitText(copy.paidTitle, 180_000);
  expect(taken, 'each of them once').toEqual(['pathPaymentStrictReceive', 'hostFunctionTypeUploadContractWasm', 'hostFunctionTypeCreateContractV2', 'transfer', 'transfer', 'set_officer', 'open_and_pay']);
  const { registrations } = await panel.run((key) => JSON.parse(localStorage.getItem(key)!) as OrgState, STORAGE_KEY);
  expect(registrations[0]!.payments).toHaveLength(1);
}, 600_000);

it('leaves the keyboard at the title of the screen when the pressed button is gone', async () => {
  const { state, recipient } = await withRegistration(organisation());
  await openPanel(state);
  await panel.waitText(copy.approveTitle);
  await settled();
  await panel.click({ selector: `#attest-${recipient}` });
  await until(() => panel.run(() => !!document.querySelector('#send-selected:not(:disabled)')), 'the payment button');
  await settled();
  await panel.run(() => document.querySelector<HTMLElement>('#send-selected')!.focus());
  for (const type of ['keyDown', 'keyUp']) await panel.send('Input.dispatchKeyEvent', { type, key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, ...(type === 'keyDown' ? { text: '\r' } : {}) });
  await panel.waitText(copy.paidTitle);
  await panel.wait(1_500);
  expect(await panel.run(() => document.activeElement?.id)).toBe('pay-title');
});

it('offers the recorded run when the live network stops a step, and says there that it is not live', async () => {
  const page = browser.pages[0]!;
  await page.goto(`${origin}/blank`);
  await page.run(() => localStorage.clear());
  await page.goto(`${origin}/org.html`);
  const offered = () => page.run(() => {
    const a = document.querySelector<HTMLAnchorElement>('.recorded-run a');
    return a && { href: a.href, tab: a.target };
  });
  expect(await offered()).toBeNull();
  // Friendbot has no canned answer, so the first setup step fails; the first person can scan before that.
  await page.click({ selector: '#setup-start' });
  await until(() => page.run(() => document.querySelector<HTMLImageElement>('.phone-qr')?.naturalWidth), 'the QR code');
  expect(await offered(), 'the code is there first').toBeNull();
  await page.waitText(copy.recordedRun);
  // It opens beside the panel, which keeps its state.
  const target = (await offered())!;
  expect(target).toEqual({ href: `${origin}/recorded.html`, tab: '_blank' });
  await page.goto(target.href);
  const label = 'Recorded run, 23 Dec 2026. Real testnet transactions, not live.';
  await page.waitText(label);
  const screen = () => page.run(() => {
    const at = document.getElementById('recorded-label')!.getBoundingClientRect();
    const frame = (document.getElementById('screen') as HTMLIFrameElement).contentDocument;
    return { title: document.getElementById('step-title')!.textContent!, text: frame?.body?.innerText ?? '', labelInView: at.top >= 0 && at.bottom <= innerHeight };
  });
  const seen: string[] = [];
  for (let step = 1; step <= 8; step++) {
    // Its title stands there before its screen: the frame shows the last one, then nothing, until the next is loaded.
    await page.run(async () => {
      const inside = () => (document.getElementById('screen') as HTMLIFrameElement).contentDocument as (Document & { read?: true }) | null;
      while (inside()?.readyState !== 'complete' || inside()!.read || !((inside()!.body?.innerText.length ?? 0) > 100)) await new Promise((resolve) => setTimeout(resolve, 20));
      inside()!.read = true;
    });
    const now = await screen();
    expect(now.labelInView).toBe(true);
    seen.push(now.title);
    if (step === 6) expect(now.text).toMatch(/FAILED on the ledger[\s\S]*Account created/);
    if (step < 8) await page.click({ selector: '#next' });
  }
  expect(new Set(seen).size).toBe(8);
});
