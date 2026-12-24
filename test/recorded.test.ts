import { NetworkError } from '@stellar/stellar-sdk';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { publicEvidence } from '../scripts/lib/evidence';
import { checkFrozen, readFrozen } from '../scripts/lib/frozen';
import { TxFailedError, TxUnknownError } from '../src/core/submit';
import { keypairFromMnemonic } from '../src/core/mnemonic';
import { NetworkTooExpensive } from '../src/core/rent';
import { explainError, isNetworkTrouble } from '../src/org/errors';
import { copy } from '../src/org/strings';
import { copy as words } from '../src/recipient/strings';
import { recordedLabel, recordedRunHtml, type RecordedRun, type RecordedStep } from '../src/site/recorded';

const source = (name: string) => readFileSync(resolve(import.meta.dirname, '../src/site', name), 'utf8');
const run = JSON.parse(source('recorded-run.json')) as RecordedRun;
const html = (repoUrl = '', recorded = run) => recordedRunHtml({
  run: recorded, outcome: (hash) => checkFrozen(hash, readFrozen(hash)), styles: source('recorded.css'), script: source('recorded-page.js'), repoUrl,
});
const data = (page: string) => JSON.parse(/<script type="application\/json" id="run">([\s\S]*?)<\/script>/.exec(page)![1]!) as {
  steps: Array<{ html: string; transactions: Array<{ label: string; failed: boolean; ledger: number; time: string; record?: string }> }> };

describe('recorded run', () => {
  it('says what it is, above every screen', () => {
    expect(recordedLabel(run.recordedAt)).toBe('Recorded run, 23 Dec 2026. Real testnet transactions, not live.');
    expect(html()).toContain(`id="recorded-label">${recordedLabel(run.recordedAt)}</p>`);
    expect(source('recorded.css')).toMatch(/\.recorded-label \{\s*position: sticky; top: 0;/);
  });

  it('shows the screens the site has now, and the panel offers it as the same steps', () => {
    const shown = (page: RecordedStep['page']) => run.steps.filter((step) => step.page === page).map(({ html: markup }) => markup).join('');
    const { approveTitle, attest, compareTitle, paidTitle, testnet } = copy;
    for (const text of [approveTitle, attest, compareTitle, paidTitle, testnet]) expect(shown('panel'), text).toContain(text);
    for (const text of [words.createKey, words.whatISigned, words.readyOffline]) expect(shown('recipient'), text).toContain(text);
    expect(copy.recordedRun).toContain('same steps');
    expect(copy.recordedRun).not.toContain('earlier version');
  });

  it('has a place of its own for the officer’s step, which the landing page opens', () => {
    const { steps } = data(html()) as unknown as { steps: { id?: string; title: string; html: string }[] };
    const named = steps.filter((step) => step.id);
    expect(named.map(({ id }) => id)).toEqual(['approve']);
    expect(named[0]!.html).toContain(copy.approveTitle);
    expect(source('recorded-page.js')).toContain('location.hash');
  });

  it('needs no airplane mode: it is named once, as a way to try the page', () => {
    const told = run.steps.map(({ title, text }) => `${title}. ${text}`).join('\n');
    expect(told.match(/airplane mode/gi)).toHaveLength(1);
    expect(told).toContain('works with no signal. Airplane mode is a way to try that.');
  });

  it('says which clock the screens and the ledger show', () => {
    // This run was recorded with the clock of the ledger, so there is nothing to explain.
    expect(html()).not.toContain('class="recorded-note"');
    // Read from the recording: a run from another place says where its clock stood.
    const at = (shown: string) => html('', { ...run, steps: run.steps.map((step) => ({ ...step, html: step.html.replace('12/23/2026, 8:10:28 PM', shown) })) });
    expect(at('12/23/2026, 11:10:28 PM')).toContain('<p class="recorded-note">The screens show local time, UTC+3. Ledger times are UTC.</p>');
    expect(at('12/23/2026, 2:40:28 PM')).toContain('local time, UTC−5:30.');
    // Every step that lists transactions gives their time in UTC, as the note says.
    for (const { transactions } of data(html()).steps) for (const { time } of transactions) expect(time).toMatch(/^\d\d:\d\d:\d\d UTC$/);
  });

  it('shows only transactions whose ledger record holds', () => {
    const shown = data(html()).steps.flatMap((step) => step.transactions);
    expect(shown.length).toBe(run.steps.flatMap((step) => step.transactions).length);
    expect(shown.filter((tx) => tx.failed).map((tx) => tx.label)).toEqual(['Plain payment']);
    const opening = run.steps.flatMap((step) => step.transactions).find((tx) => tx.label === 'Opening and first payment')!;
    const { transaction } = JSON.parse(readFileSync(resolve(import.meta.dirname, '../docs/ledger', `${opening.hash}.json`), 'utf8')) as { transaction: { ledger: number } };
    expect(shown.find((tx) => tx.label === opening.label)).toMatchObject({ failed: false, ledger: transaction.ledger });
    const changed = structuredClone(run);
    changed.steps[5]!.transactions[0]!.hash = 'a'.repeat(64);
    expect(() => html('', changed)).toThrow();
  });

  it('holds no private data, no scripts in the screens and nothing to operate', () => {
    const page = html();
    expect(page).not.toMatch(/\bS[A-Z2-7]{55}\b/);
    // Beside the ledger links there is the address the first screen shows, in the words for its QR code, and the name of the SVG language.
    const elsewhere = [...page.matchAll(/(.{0,16})(https?:\/\/(?!stellar\.expert\/)[^\s"'\\<>)]+)/g)].filter(([, , url]) => url !== 'http://www.w3.org/2000/svg');
    expect(elsewhere.map(([, before, url]) => `${before!.slice(-'QR code for '.length)}${url}`)).toEqual(['QR code for https://www.farfield.cash/recipient.html']);
    expect(page.match(/<script/g)).toHaveLength(2);
    for (const step of data(page).steps) {
      expect(step.html).not.toMatch(/<script|\son[a-z]+=/i);
      expect(step.html).not.toMatch(/<(?:a|button|input|select|summary|textarea)(?! tabindex="-1")[\s>]/);
    }
  });

  it('links the kept records once the repository has an address', () => {
    expect(html()).not.toContain('docs/ledger');
    expect(data(html('https://example.org/farfield/')).steps[5]!.transactions[0]!.record).toMatch(/^https:\/\/example\.org\/farfield\/blob\/main\/docs\/ledger\/[0-9a-f]{64}\.json$/);
  });
});

describe('the guard on what a recording may hold', () => {
  // The public test phrase of BIP-39 and its first Stellar key. Nobody keeps anything there.
  const phrase = `${'abandon '.repeat(11)}about`;
  const key = keypairFromMnemonic(phrase).secret();
  const step = (markup: string) => JSON.stringify({ steps: [{ html: markup }] });

  it.each<[string, string]>([
    ['a secret key', step(`<code>${key}</code>`)],
    ['a secret key split over two elements, as the backup card writes it', step(`<h3>Secret key</h3><code dir="ltr">${key.slice(0, 28)}</code><code dir="ltr">${key.slice(28)}</code>`)],
    ['recovery words in one text', step(`<p>${phrase}</p>`)],
    ['recovery words in a list, as the backup card writes them', step(`<ol lang="en">\n${phrase.split(' ').map((word) => `<li>${word}</li>`).join('\n')}</ol>`)],
    ['recovery words in fields', step(phrase.split(' ').map((word) => `<input value="${word}">`).join(''))],
  ])('refuses %s, and does not repeat it', (_what, text) => {
    expect(() => publicEvidence(text)).toThrow(/^refusing to write evidence/);
    try { publicEvidence(text); } catch (error) { expect(String(error)).not.toMatch(/abandon|S[A-Z2-7]{20}/); }
  });

  it('refuses anything it is told is private, such as the QR of a backup card', () => {
    const qr = 'data:image/gif;base64,R0lGODdhAQABAPAAAP8AAAAAACwAAAAAAQABAAACAkQBADs=';
    expect(() => publicEvidence(step(`<img src="${qr}">`), [qr])).toThrow('refusing to write evidence: private data of this run');
    expect(publicEvidence(step('<img src="data:,">'), [qr])).toBe(step('<img src="data:,">'));
    // An empty value would match everything; it means the caller did not find what it wanted to protect.
    expect(() => publicEvidence('{}', [''])).toThrow('refusing to write evidence');
  });

  it('lets addresses, hashes and the recording itself through', () => {
    const address = keypairFromMnemonic(phrase).publicKey();
    const text = step(`<code>${address}</code><code>${address}</code><a>${'ab'.repeat(32)}</a>`);
    expect(publicEvidence(text)).toBe(text);
    expect(() => publicEvidence(source('recorded-run.json'))).not.toThrow();
  });
});

describe('when the panel points to it', () => {
  it.each<[string, unknown, boolean]>([
    ['a price the account cannot pay', new NetworkTooExpensive(2n, 1n), true],
    ['no network', new TypeError('Failed to fetch'), true],
    ['an overloaded Horizon', new Error('Horizon 504 for /accounts'), true],
    ['an overloaded RPC', new Error('Request failed with status code 503'), true],
    ['a rate limit', new Error('classic payment submission failed: Error: Request failed with status code 429'), true],
    ['an internal error of the RPC', { code: -32603, message: 'internal error' }, true],
    ['an account the RPC did not return', new Error('Account not found: GABC'), true],
    ['a Horizon error without text', new NetworkError('', { status: 503 } as never), true],
    ['no answer from friendbot', new Error('friendbot failed for G: 503'), true],
    ['an unknown outcome', new TxUnknownError('a'.repeat(64)), true],
    ['a transaction the network dropped', new TxFailedError('send ERROR', 'a'.repeat(64)), true],
    ['the contract\'s own refusal', new Error('HostError: Error(Contract, #4)'), false],
    ['a used signature', new Error('nonce already exists for address'), false],
    ['a problem in this browser', new Error('This browser did not save the registration.'), false],
  ])('%s', (_what, error, expected) => {
    expect(isNetworkTrouble(explainError(error))).toBe(expected);
  });
});
