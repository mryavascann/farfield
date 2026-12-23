/**
 * The built demo site in a real browser, with its real stylesheets: `npm run test:browser`.
 * Horizon and RPC answers are canned and the browser cannot reach any other host.
 */
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { extname, join, normalize, sep } from 'node:path';
import { Keypair } from '@stellar/stellar-sdk/base';
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import { buildSite } from '../../scripts/build-site';
import { keypairFromMnemonic } from '../../src/core/mnemonic';
import { TESTNET, USDC } from '../../src/core/network';
import { SETUP_STEPS } from '../../src/core/org-setup';
import { encodeRegistrationToken } from '../../src/core/token';
import { signTrustAuthorization } from '../../src/core/trust-auth';
import { STORAGE_KEY, addRegistration, newOrgState, type OrgState } from '../../src/org/model';
import { copy } from '../../src/org/strings';
import { copy as words } from '../../src/recipient/strings';
import { launch, until, type Browser, type Page } from './chrome';
import { LEDGER, cannedNetwork } from './network';

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.wasm': 'application/wasm', '.webp': 'image/webp',
  '.png': 'image/png', '.webmanifest': 'application/manifest+json',
};
const admin = Keypair.random();
/** Accounts the canned Horizon knows. */
const opened = new Set<string>();
let site: string;
let server: Server;
let origin: string;
let browser: Browser;

beforeAll(async () => {
  site = await mkdtemp(join(tmpdir(), 'farfield-site-'));
  await buildSite(site, { ledger: LEDGER, unixSeconds: Math.floor(Date.now() / 1000) });
  server = createServer((request, response) => {
    const path = normalize(join(site, new URL(request.url!, 'http://localhost').pathname));
    if (request.url === '/blank') return void response.writeHead(200, { 'content-type': TYPES['.html'] }).end();
    void (path.startsWith(site + sep) ? readFile(path) : Promise.reject(new Error('outside'))).then(
      (body) => response.writeHead(200, { 'content-type': TYPES[extname(path)] ?? 'text/plain' }).end(body),
      () => response.writeHead(404).end(),
    );
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  browser = await launch(cannedNetwork(admin.publicKey(), opened));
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

async function openPanel(state: OrgState): Promise<void> {
  panel = browser.pages[0]!;
  await panel.goto(`${origin}/blank`);
  await panel.run((key, value) => {
    localStorage.clear();
    localStorage.setItem('farfield/lang', 'en');
    localStorage.setItem(key, value);
  }, STORAGE_KEY, JSON.stringify(state));
  await panel.goto(`${origin}/org.html`);
  await panel.waitText('Organisation ready.');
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

beforeEach(() => { browser.refused.length = 0; });

it('draws an error box only when there is an error to read', async () => {
  const { state, recipient } = await withRegistration(organisation());
  await openPanel(state);
  const field = `#ref-${recipient}`;
  expect(await panel.run(drawnByMistake)).toEqual([]);
  await panel.type(field, 'HH-0042');
  expect(await panel.run((id) => document.getElementById(id)!.textContent, `hash-${recipient}`)).toContain('Claim hash');
  expect(await panel.run(drawnByMistake)).toEqual([]);

  await panel.type(field, '');
  await panel.click({ text: 'Attest' });
  await panel.waitText('Enter the programme number.');
  const box = await panel.run((id) => document.getElementById(id)!.getBoundingClientRect().height, `ref-${recipient}-error`);
  expect(box).toBeGreaterThan(10);
  expect(await panel.run(drawnByMistake)).toEqual([]);
  expect(panel.errors).toEqual([]);
  expect(browser.refused).toEqual([]);
});

it('attests one person per decision, not per double click or held key', async () => {
  let state = organisation();
  const people: string[] = [];
  for (let i = 0; i < 3; i++) {
    const next = await withRegistration(state);
    ({ state } = next);
    people.push(next.recipient);
  }
  await openPanel(state);
  const attested = () => panel.run((key) => (JSON.parse(localStorage.getItem(key)!) as OrgState).registrations.filter((r) => r.status === 'attested').length, STORAGE_KEY);
  // Enter held on the guide's button moves the focus to the first card, and no further.
  await panel.run((id) => document.getElementById(id)!.focus(), 'guide-go');
  await panel.holdEnter(5);
  expect(await panel.run(() => document.activeElement!.id)).toBe(`ref-${people[0]}`);
  expect(await attested()).toBe(0);

  await panel.click({ selector: `#attest-${people[0]}` });
  expect(await attested()).toBe(1);
  // With the notice on screen the next card's button lands where this one was.
  await panel.doubleClick({ selector: `#attest-${people[1]}` });
  expect(await attested()).toBe(2);
});

/** Where an element is in the window, and which element has the focus. */
const place = (page: Page, id: string) => page.run((name) => {
  const box = document.getElementById(name)?.getBoundingClientRect();
  return { top: box?.top, visible: !!box && box.top < innerHeight && box.bottom > 0, focus: document.activeElement?.id };
}, id);

it('leads one person with two tabs from the guide to the comparison, and the money appears by itself', async () => {
  await openPanel(organisation());
  await panel.click({ text: copy.openRecipient });
  const recipient = await browser.page('/recipient.html');
  await recipient.click({ text: words.createKey });
  await until(() => recipient.run(() => (document.querySelector<HTMLImageElement>('.backup-card > img')?.naturalWidth ?? 0) > 0), 'the backup card image');
  await recipient.click({ selector: '.confirm-check' });
  await recipient.click({ text: words.continue });
  await recipient.click({ text: words.sendToPanel });
  await recipient.waitText('The organisation panel has your registration');
  await recipient.waitText(words.registerAnother);
  await recipient.waitText(words.readyOffline);
  expect(await recipient.run(drawnByMistake)).toEqual([]);
  const address = await recipient.run(() => (JSON.parse(localStorage.getItem('farfield/v1')!) as { recipient: string }).recipient);

  await panel.front();
  await panel.click({ text: copy.goOfficer });
  const card = await place(panel, `card-${address}`);
  expect(card).toMatchObject({ visible: true, focus: `ref-${address}` });
  expect(card.top).toBeGreaterThanOrEqual(0);
  expect(card.top).toBeLessThan(120);
  expect(await panel.run((id) => (document.getElementById(id) as HTMLInputElement).value, `ref-${address}`)).toBe('HH-0001');
  expect(await panel.run(drawnByMistake)).toEqual([]);
  await panel.click({ text: copy.attest });

  expect(await place(panel, 'guide-go')).toMatchObject({ visible: true, focus: 'guide-go' });
  await panel.click({ text: copy.goCompare });
  await panel.waitText(copy.todaySend);
  const scene = await place(panel, 'compare');
  expect(scene).toMatchObject({ visible: true, focus: 'compare-title' });
  expect(scene.top).toBeGreaterThanOrEqual(0);
  expect(scene.top).toBeLessThan(120);
  const enabled = (id: string) => panel.run((name) => !(document.getElementById(name) as HTMLButtonElement).disabled, id);
  expect(await enabled('compare-today')).toBe(true);
  expect(await enabled('compare-farfield')).toBe(false);
  await panel.click({ selector: `#sel-${address}` });
  expect(await enabled('send-selected')).toBe(true);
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

it('offers the recorded run when the live network stops a step, and says there that it is not live', async () => {
  const page = browser.pages[0]!;
  await page.goto(`${origin}/blank`);
  await page.run(() => localStorage.clear());
  await page.goto(`${origin}/org.html`);
  expect(await page.text()).not.toContain(copy.recordedRunLink);
  // Friendbot has no canned answer, so the first setup step fails.
  await page.click({ selector: '#setup-start' });
  await page.waitText(copy.recordedRunLink, 40_000);
  // It opens beside the panel, which keeps its state.
  const target = await page.run((text) => {
    const a = [...document.querySelectorAll('a')].find((link) => link.innerText === text)!;
    return { href: a.href, tab: a.target };
  }, copy.recordedRunLink);
  expect(target).toEqual({ href: `${origin}/recorded.html`, tab: '_blank' });
  await page.goto(target.href);
  const label = 'Recorded run, 22 Dec 2026, with an earlier version of the screens. Real testnet transactions, not live.';
  await page.waitText(label);
  const screen = () => page.run(() => {
    const at = document.getElementById('recorded-label')!.getBoundingClientRect();
    const frame = (document.getElementById('screen') as HTMLIFrameElement).contentDocument;
    return { title: document.getElementById('step-title')!.textContent!, text: frame?.body?.innerText ?? '', labelInView: at.top >= 0 && at.bottom <= innerHeight };
  });
  const seen: string[] = [];
  for (let step = 1; step <= 8; step++) {
    await until(async () => (await screen()).text.length > 100, `the recorded screen of step ${step}`);
    const now = await screen();
    expect(now.labelInView).toBe(true);
    seen.push(now.title);
    if (step === 6) expect(now.text).toMatch(/FAILED on the ledger[\s\S]*Account created/);
    if (step < 8) await page.click({ selector: '#next' });
  }
  expect(new Set(seen).size).toBe(8);
});
