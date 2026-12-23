import { NetworkError } from '@stellar/stellar-sdk';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { checkFrozen, readFrozen } from '../scripts/lib/frozen';
import { TxFailedError, TxUnknownError } from '../src/core/submit';
import { NetworkTooExpensive } from '../src/core/rent';
import { explainError, isNetworkTrouble } from '../src/org/errors';
import { copy } from '../src/org/strings';
import { recordedLabel, recordedRunHtml, type RecordedRun } from '../src/site/recorded';

const source = (name: string) => readFileSync(resolve(import.meta.dirname, '../src/site', name), 'utf8');
const run = JSON.parse(source('recorded-run.json')) as RecordedRun;
const html = (repoUrl = '', recorded = run) => recordedRunHtml({
  run: recorded, outcome: (hash) => checkFrozen(hash, readFrozen(hash)), styles: source('recorded.css'), script: source('recorded-page.js'), repoUrl,
});
const data = (page: string) => JSON.parse(/<script type="application\/json" id="run">([\s\S]*?)<\/script>/.exec(page)![1]!) as {
  steps: Array<{ html: string; transactions: Array<{ label: string; failed: boolean; ledger: number; time: string; record?: string }> }> };

describe('recorded run', () => {
  it('says what it is, above every screen', () => {
    expect(recordedLabel(run.recordedAt)).toBe('Recorded run, 22 Dec 2026, with an earlier version of the screens. Real testnet transactions, not live.');
    expect(html()).toContain(`id="recorded-label">${recordedLabel(run.recordedAt)}</p>`);
    expect(source('recorded.css')).toMatch(/\.recorded-label \{\s*position: sticky; top: 0;/);
  });

  it('is offered in the panel as what it is: made with these screens or with earlier ones', () => {
    const current = run.steps.some((step) => step.html.includes(copy.approveTitle));
    expect(copy.recordedRun.includes('recorded with an earlier version of these screens')).toBe(!current);
    expect(copy.recordedRun.includes('same steps')).toBe(current);
  });

  it('says which clock the screens and the ledger show', () => {
    expect(html()).toContain('<p class="recorded-note">The screens show local time, UTC+3. Ledger times are UTC.</p>');
    // Read from the recording: another place, or none where the two clocks agree.
    const at = (shown: string) => html('', { ...run, steps: run.steps.map((step) => ({ ...step, html: step.html.replace('12/22/2026, 2:52:02 PM', shown) })) });
    expect(at('12/22/2026, 6:22:02 AM')).toContain('local time, UTC−5:30.');
    expect(at('12/22/2026, 11:52:02 AM')).not.toContain('class="recorded-note"');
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
    expect(page).not.toMatch(/https?:\/\/(?!stellar\.expert\/)/);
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
