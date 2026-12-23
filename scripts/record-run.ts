/**
 * Walk one registration through the app with real testnet transactions and keep every screen as it was.
 * The result is what the site's recorded run shows when the test network is too expensive or unreachable.
 *
 *   npx tsx scripts/record-run.ts            the hosted site
 *   npx tsx scripts/record-run.ts --local    the pages in site/ (npm run build:site), opened under the hosted address
 *
 * Every key is made by the two pages during the run. None of them is printed or kept.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { extname, resolve } from 'node:path';
import { STORAGE_KEY, type OrgState } from '../src/org/model';
import { copy, setupTransactionLabel } from '../src/org/strings';
import type { RecordedRun, RecordedStep } from '../src/site/recorded';
import { copy as words } from '../src/recipient/strings';
import { launch, until, type Page } from '../test/browser/chrome';
import { publicEvidence } from './lib/evidence';
import { screen } from './lib/screen';

const SITE = 'https://www.farfield.cash';
const LOCAL = process.argv.includes('--local');
const ROOT = resolve(import.meta.dirname, '..');
const FILE = resolve(ROOT, 'src', 'site', 'recorded-run.json');
const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.webmanifest': 'application/manifest+json', '.wasm': 'application/wasm', '.webp': 'image/webp', '.png': 'image/png',
};
function file(name: string): { type: string; body: Buffer } | undefined {
  const path = resolve(ROOT, 'site', name);
  return existsSync(path) ? { type: TYPES[extname(name)] ?? 'application/octet-stream', body: readFileSync(path) } : undefined;
}
/** Secret keys and recovery words a page keeps in its browser: the recording is checked against them. */
const kept = (page: Page) => page.run(() => {
  const all = Object.values({ ...localStorage }).join(' ');
  return [...all.match(/\bS[A-Z2-7]{55}\b/g) ?? [], ...[...all.matchAll(/"mnemonic":"([^"]+)"/g)].map(([, words]) => words!)];
});

const browser = await launch(undefined, LOCAL ? { origin: SITE, file } : undefined);
try {
  const panel = browser.pages[0]!;
  const steps: RecordedStep[] = [];
  const secrets: string[] = [];
  // The screens then show the same clock as the ledger.
  const clock = (page: Page) => page.send('Emulation.setTimezoneOverride', { timezoneId: 'UTC' });
  const styles = {} as RecordedRun['styles'];
  const state = () => panel.run((key) => JSON.parse(localStorage.getItem(key)!) as OrgState, STORAGE_KEY);
  async function keep(of: RecordedStep['page'], page: Page, title: string, text: string, transactions: RecordedStep['transactions'] = [], focus?: string[]): Promise<void> {
    const { html, styles: css } = await page.run(screen);
    styles[of] = css;
    steps.push({ page: of, title, text, html, transactions, ...(focus ? { focus } : {}) });
    console.log(`${steps.length}. ${title}`, transactions.map(({ hash }) => hash.slice(0, 10)).join(' '));
  }

  await clock(panel);
  await panel.goto(`${SITE}/org.html`);
  await panel.run(() => localStorage.setItem('farfield/lang', 'en'));
  await panel.click({ selector: '#setup-start' });
  await panel.waitText(copy.registerTitle);
  // Which transactions the setup sent is known at its end.
  const setupTransactions: RecordedStep['transactions'] = [];
  await keep('panel', panel, 'The organisation shows one code', 'Start makes real test accounts, test USDC and the organisation\'s own copy of the contract. Meanwhile the first phone can already scan.', setupTransactions);
  await panel.click({ selector: '#register-details > summary' });
  await panel.click({ selector: '#open-recipient' });
  const phone = await browser.page('/recipient.html');
  await phone.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  await clock(phone);
  await phone.waitText(words.createKey);
  await phone.waitText(words.readyOffline, 60_000);
  await keep('recipient', phone, 'The recipient opens the page', 'No wallet and no account. Once opened, the page works with no signal. Airplane mode is a way to try that.');
  await phone.click({ text: words.createKey });
  await phone.waitText(words.backupInstruction);
  // The pictures of the backup card hold the key too.
  secrets.push(...await phone.run(() => [...document.querySelectorAll<HTMLImageElement>('.backup-card img')].map((img) => img.src)));
  if (!secrets.length) throw new Error('The backup card had no picture to protect.');
  await phone.click({ selector: '.confirm-check' });
  await phone.click({ text: words.continue });
  await phone.waitText(words.sendToPanel, 20_000);
  await keep('recipient', phone, 'The key signs one thing', 'The phone made a key, saved a private backup (left out of this recording) and signed only the permission to receive USDC.');
  await phone.click({ text: words.sendToPanel });
  await phone.waitText('has your registration', 60_000);

  await panel.front();
  await panel.waitText(copy.setupDone, 180_000);
  const setup = (await state()).setup;
  for (const [label, hash] of Object.entries(setup.txs)) {
    if (/^[0-9a-f]{64}$/.test(hash)) setupTransactions.push({ hash, label: setupTransactionLabel(label) });
  }
  await panel.waitText(copy.approveTitle);
  await keep('panel', panel, 'The field officer checks the person', 'Four digits match the phone to the registration. The programme number ties the payment to the person on the list.', [], ['.approve']);
  await panel.click({ text: copy.attest });
  await panel.click({ selector: '#see-compare' });
  await panel.click({ selector: '#compare-today' }, 30_000);
  await panel.waitText('FAILED on the ledger', 60_000);
  const comparison = async () => (await state()).registrations[0]!;
  await keep('panel', panel, 'A plain payment fails', 'The address is not an account yet and has not accepted USDC, so today\'s payment is refused on the ledger.',
    [{ hash: (await comparison()).comparison!.classicHash!, label: 'Plain payment' }], ['#compare', '.compare-cards > :first-child']);
  await panel.click({ selector: '#compare-farfield' });
  await panel.waitText('USDC credited', 90_000);
  await keep('panel', panel, 'One transaction opens and pays', 'The same address, seconds later: account, USDC trustline and first payment in one transaction. The recipient paid nothing and signed nothing new.',
    [{ hash: (await comparison()).payments[0]!.hash, label: 'Opening and first payment' }], ['#compare', '.compare-cards > :last-child']);

  await phone.front();
  await phone.waitText('37.42 USDC', 60_000);
  await keep('recipient', phone, 'The money is there', 'The recipient\'s page finds the balance by itself.');

  await panel.front();
  await panel.click({ selector: '#compare-back' });
  await panel.click({ selector: `#pay-${(await comparison()).recipient}` });
  await until(async () => (await comparison()).payments.length > 1, 'the next payment', 90_000);
  await panel.waitText('Payment 2 sent');
  // The panel then reads the contract again; its totals should count this payment too.
  await until(() => panel.run((total) => document.body.textContent!.includes(total) && !document.querySelector<HTMLButtonElement>('.tranche button')!.disabled, '74.84'), 'the totals after the next payment', 60_000);
  await keep('panel', panel, 'The next payment needs no signature', 'Later payments go to the same person without a visit and without a new signature.',
    [{ hash: (await comparison()).payments[1]!.hash, label: 'Next payment' }], ['.paid-done', '.paid', '.paid .notice']);

  const [phoneSecrets, panelSecrets] = [await kept(phone), await kept(panel)];
  if (!phoneSecrets.length || !panelSecrets.length) throw new Error('The secrets of this run were not found, so the recording cannot be checked against them.');
  secrets.push(...phoneSecrets, ...panelSecrets);
  const run: RecordedRun = { recordedAt: new Date().toISOString(), site: LOCAL ? `site/ of this repository, opened as ${SITE}` : SITE, contract: setup.contractId!, styles, steps };
  writeFileSync(FILE, publicEvidence(JSON.stringify(run), secrets) + '\n');
  console.log(`${steps.length} screens, ${steps.flatMap((s) => s.transactions).length} transactions kept in ${FILE}`);
} finally {
  await browser.close();
}
