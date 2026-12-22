/**
 * Walk the two-tab route on the hosted site with real testnet transactions and keep every screen as it was.
 * The result is what the site's recorded run shows when the test network is too expensive or unreachable.
 */
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { STORAGE_KEY, type OrgState } from '../src/org/model';
import { copy } from '../src/org/strings';
import { copy as words } from '../src/recipient/strings';
import { launch, until, type Page } from '../test/browser/chrome';
import { publicEvidence } from './lib/evidence';

const SITE = process.argv[2] ?? 'https://www.farfield.cash';
const FILE = resolve(import.meta.dirname, '..', 'src', 'site', 'recorded-run.json');

export interface RecordedStep {
  page: 'panel' | 'recipient';
  title: string;
  text: string;
  html: string;
  /** Where the screen was scrolled to. */
  top: number;
  transactions: Array<{ hash: string; label: string }>;
}
export interface RecordedRun {
  recordedAt: string;
  site: string;
  contract: string;
  styles: Record<RecordedStep['page'], string>;
  steps: RecordedStep[];
}

/** The page's own markup: no scripts, and what fields and boxes hold written into it. */
const screen = (page: Page) => page.run(() => {
  const body = document.body.cloneNode(true) as HTMLElement;
  const fields = 'input, textarea, select';
  const live = document.body.querySelectorAll<HTMLInputElement>(fields);
  body.querySelectorAll<HTMLInputElement>(fields).forEach((copy, i) => {
    copy.setAttribute('value', live[i]!.value);
    copy.toggleAttribute('checked', live[i]!.checked);
  });
  body.querySelectorAll('script, video').forEach((node) => node.remove());
  return { html: body.innerHTML, className: document.body.className, top: Math.round(scrollY), styles: [...document.querySelectorAll('style')].map((s) => s.textContent).join('\n') };
});

const browser = await launch();
try {
  const panel = browser.pages[0]!;
  const steps: RecordedStep[] = [];
  const styles = {} as RecordedRun['styles'];
  const state = () => panel.run((key) => JSON.parse(localStorage.getItem(key)!) as OrgState, STORAGE_KEY);
  async function keep(of: RecordedStep['page'], page: Page, title: string, text: string, transactions: RecordedStep['transactions'] = []): Promise<void> {
    const { html, top, styles: css } = await screen(page);
    styles[of] = css;
    steps.push({ page: of, title, text, html, top, transactions });
    console.log(`${steps.length}. ${title}`, transactions.map(({ hash }) => hash.slice(0, 10)).join(' '));
  }

  await panel.goto(`${SITE}/org.html`);
  await panel.run(() => localStorage.setItem('farfield/lang', 'en'));
  await panel.click({ selector: '#setup-start' });
  await panel.waitText('Setting up…');
  await panel.click({ selector: '#guide-recipient' });
  const phone = await browser.page('/recipient.html');
  await phone.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  await phone.waitText(words.createKey);
  await keep('recipient', phone, 'The recipient opens the page', 'No wallet and no account. The page also works in airplane mode once it has been opened.');
  await phone.click({ text: words.createKey });
  await phone.waitText(words.backupInstruction);
  await phone.click({ selector: '.confirm-check' });
  await phone.click({ text: words.continue });
  await phone.waitText(words.sendToPanel, 20_000);
  await keep('recipient', phone, 'The key signs one thing', 'The phone made a key, saved a private backup (left out of this recording) and signed only the permission to receive USDC.');
  await phone.click({ text: words.sendToPanel });
  await phone.waitText('has your registration');

  await panel.front();
  await panel.waitText('Organisation ready.', 180_000);
  const setup = (await state()).setup;
  await keep('panel', panel, 'The organisation is ready', 'Real test accounts, test USDC and the organisation\'s own copy of the contract.',
    Object.entries(setup.txs ?? {}).flatMap(([label, hash]) => typeof hash === 'string' && /^[0-9a-f]{64}$/.test(hash) ? [{ hash, label }] : []));
  await panel.click({ selector: '#guide-go' });
  await panel.waitText(copy.newTitle);
  await keep('panel', panel, 'The field officer checks the person', 'Four digits match the phone to the registration. The programme number ties the payment to the person on the list.');
  await panel.click({ text: copy.attest });
  await panel.click({ selector: '#guide-go' });
  await panel.waitText('Send a plain USDC payment');
  await panel.click({ selector: '#compare-today' });
  await panel.waitText('FAILED on the ledger', 60_000);
  const comparison = async () => (await state()).registrations[0]!;
  await keep('panel', panel, 'A plain payment fails', 'The address is not an account yet and has not accepted USDC, so today\'s payment is refused on the ledger.',
    [{ hash: (await comparison()).comparison!.classicHash!, label: 'Plain payment' }]);
  await panel.click({ selector: '#compare-farfield' });
  await panel.waitText('USDC credited', 90_000);
  await keep('panel', panel, 'One transaction opens and pays', 'The same address, seconds later: account, USDC trustline and first payment in one transaction. The recipient paid nothing and signed nothing new.',
    [{ hash: (await comparison()).payments[0]!.hash, label: 'Opening and first payment' }]);

  await phone.front();
  await phone.waitText('37.42 USDC', 60_000);
  await phone.run(() => scrollTo(0, 0));
  await keep('recipient', phone, 'The money is there', 'The recipient\'s page finds the balance by itself.');

  await panel.front();
  await panel.click({ text: copy.nextTranche });
  await until(async () => (await comparison()).payments.length > 1, 'the next tranche', 90_000);
  await panel.waitText(copy.nextTranche);
  await panel.run(() => document.querySelector('.tranche')!.scrollIntoView({ block: 'center' }));
  await keep('panel', panel, 'The next payment needs no signature', 'Later tranches go to the same person without a visit and without a new signature.',
    [{ hash: (await comparison()).payments[1]!.hash, label: 'Next tranche' }]);

  const run: RecordedRun = { recordedAt: new Date().toISOString(), site: SITE, contract: setup.contractId!, styles, steps };
  writeFileSync(FILE, publicEvidence(JSON.stringify(run)) + '\n');
  console.log(`${steps.length} screens, ${steps.flatMap((s) => s.transactions).length} transactions kept in ${FILE}`);
} finally {
  await browser.close();
}
