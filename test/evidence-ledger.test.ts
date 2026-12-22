import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { linkedTransactions } from '../scripts/evidence-freeze';
import { verifyEvidence } from '../scripts/evidence-verify';
import { checkFrozen, frozenHashes, readFrozen, type FrozenTransaction } from '../scripts/lib/frozen';

const evidence = JSON.parse(readFileSync('docs/evidence.json', 'utf8'));
const opening: string = evidence.transactions.opening.hash;
const only = (hash: string, change: (record: FrozenTransaction) => void) => {
  const record = structuredClone(readFrozen(hash));
  change(record);
  return verifyEvidence({ transactions: Object.fromEntries(Object.entries(evidence.transactions).filter(([, tx]) => (tx as { hash: string }).hash === hash)) as never }, [], () => record)[0]!;
};
/** Change one character in the middle of a base64 value, keeping its length. */
const flip = (text: string) => {
  const at = Math.floor(text.length / 2);
  return text.slice(0, at) + (text[at] === 'A' ? 'B' : 'A') + text.slice(at + 1);
};

describe('ledger records in the repository', () => {
  it('hold every transaction the documents link to', () => {
    expect(frozenHashes()).toEqual(expect.arrayContaining(linkedTransactions()));
  });

  it('prove the published evidence without a network', () => {
    const fetch = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('no network'));
    const rows = verifyEvidence(evidence, frozenHashes(), readFrozen);
    expect(rows.filter((row) => !row.ok)).toEqual([]);
    expect(rows).toHaveLength(frozenHashes().length);
    expect(rows.find((row) => row.key === 'batch29')?.text).toContain('opened and paid 29 accounts, each signed only trust');
    expect(rows.find((row) => row.key === 'rejection.c')?.text).toContain('refused: nonce already exists');
    expect(fetch).not.toHaveBeenCalled();
    fetch.mockRestore();
  });

  it.each<[string, (record: FrozenTransaction) => void]>([
    ['the signed envelope', (r) => { r.transaction.envelope_xdr = flip(r.transaction.envelope_xdr); }],
    ['the result', (r) => { r.transaction.result_xdr = flip(r.transaction.result_xdr); }],
    ['the ledger\'s results', (r) => { r.ledger.resultSetXdr = flip(r.ledger.resultSetXdr); }],
    ['the ledger header', (r) => { r.ledger.headerXdr = flip(r.ledger.headerXdr); }],
    ['the fee', (r) => { r.transaction.fee_charged = '1'; }],
    ['who was paid', (r) => { r.effects._embedded.records.find((e) => e.type === 'account_credited' && e.asset_code === 'USDC')!.amount = '9999.0000000'; }],
    ['who was opened', (r) => { r.effects._embedded.records.find((e) => e.type === 'account_created')!.account = evidence.contractId; }],
    ['the record of another transaction', (r) => { Object.assign(r, readFrozen(evidence.transactions.todayOpened.hash)); }],
  ])('do not pass after a change to %s', (_what, change) => {
    expect(only(opening, () => {}).ok).toBe(true);
    expect(only(opening, change).ok).toBe(false);
  });

  it('follow a fee-bump envelope to the transaction inside it', () => {
    const hash = 'ae248fdf59a0107ae1b19797aa2c45e3739957b1a24c16579e464db33ac35ebc';
    const record = readFrozen(hash);
    expect(checkFrozen(hash, record)).toMatchObject({ successful: true, resultCode: 'extendFootprintTtlSuccess', feeStroops: 49_065_637_804 });
    const changed = structuredClone(record);
    changed.transaction.envelope_xdr = flip(changed.transaction.envelope_xdr);
    expect(() => checkFrozen(hash, changed)).toThrow();
  });

  it('do not pass when a refusal has another reason', () => {
    const { a, b } = { a: evidence.transactions['rejection.a'], b: evidence.transactions['rejection.b'] };
    const swapped = { transactions: { 'rejection.a': b, 'rejection.b': a } };
    expect(verifyEvidence(swapped, [], readFrozen).map((row) => row.ok)).toEqual([false, false]);
  });
});
