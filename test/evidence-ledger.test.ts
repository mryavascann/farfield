import { readFileSync } from 'node:fs';
import { Keypair, TransactionBuilder, hash as sha256, xdr } from '@stellar/stellar-sdk';
import { describe, expect, it, vi } from 'vitest';
import { linkedTransactions } from '../scripts/evidence-freeze';
import { verifyEvidence } from '../scripts/evidence-verify';
import { TESTNET } from '../src/core/network';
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

const envelopeOf = (record: FrozenTransaction) => xdr.TransactionEnvelope.fromXdr(record.transaction.envelope_xdr, 'base64').value as xdr.TransactionV1Envelope;
const envelope = (tx: xdr.Transaction, signatures: xdr.DecoratedSignature[]) =>
  xdr.TransactionEnvelope.envelopeTypeTx(new xdr.TransactionV1Envelope({ tx, signatures })).toXdr('base64');
/** The same record around another transaction, properly signed, with every hash after it computed again. */
function rebuild(record: FrozenTransaction, auth: (entries: xdr.SorobanAuthorizationEntry[]) => xdr.SorobanAuthorizationEntry[]): FrozenTransaction {
  const { memo, cond, ext, fee, seqNum, operations } = envelopeOf(record).tx;
  const body = operations[0]!.body;
  if (body.type !== 'invokeHostFunction') throw new Error('not a contract call');
  const { hostFunction, auth: entries } = body.invokeHostFunctionOp;
  const signer = Keypair.random();
  const tx = TransactionBuilder.fromXDR(envelope(new xdr.Transaction({
    memo, cond, ext, fee, seqNum, sourceAccount: signer.xdrMuxedAccount(),
    operations: [new xdr.Operation({ sourceAccount: null, body: xdr.OperationBody.invokeHostFunction(new xdr.InvokeHostFunctionOp({ hostFunction, auth: auth([...entries]) })) })],
  }), []), TESTNET.networkPassphrase);
  tx.sign(signer);
  const replace = (base64: string, from: string, to: string) => Buffer.from(Buffer.from(base64, 'base64').toString('hex').replace(from, to), 'hex').toString('base64');
  const digest = (base64: string) => Buffer.from(sha256(Buffer.from(base64, 'base64'))).toString('hex');
  const made = structuredClone(record);
  made.transaction.envelope_xdr = tx.toXDR();
  made.transaction.hash = Buffer.from(tx.hash()).toString('hex');
  made.ledger.resultSetXdr = replace(record.ledger.resultSetXdr, record.transaction.hash, made.transaction.hash);
  made.ledger.headerXdr = replace(record.ledger.headerXdr, digest(record.ledger.resultSetXdr), digest(made.ledger.resultSetXdr));
  made.ledger.hash = digest(made.ledger.headerXdr);
  return made;
}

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
    ['who signed the envelope', (r) => { r.transaction.envelope_xdr = envelope(envelopeOf(r).tx, []); }],
    ['when the ledger closed', (r) => { r.transaction.created_at = '2030-01-01T00:00:00Z'; }],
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

  it('do not pass when a recipient signed anything besides trust', () => {
    const record = readFrozen(opening);
    const claim = { ...evidence.transactions.opening };
    const verify = (made: FrozenTransaction) =>
      verifyEvidence({ transactions: { opening: { ...claim, hash: made.transaction.hash } } }, [], () => made)[0]!;
    expect(verify(rebuild(record, (entries) => entries))).toMatchObject({ ok: true });
    const more = verify(rebuild(record, (entries) => {
      const trust = entries.find((e) => e.rootInvocation.function.type === 'sorobanAuthorizedFunctionTypeContractFn' &&
        String(e.rootInvocation.function.contractFn.functionName) === 'trust')!;
      const { contractAddress, args } = (trust.rootInvocation.function as Extract<xdr.SorobanAuthorizedFunction, { type: 'sorobanAuthorizedFunctionTypeContractFn' }>).contractFn;
      return [...entries, new xdr.SorobanAuthorizationEntry({
        credentials: trust.credentials,
        rootInvocation: new xdr.SorobanAuthorizedInvocation({
          function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(new xdr.InvokeContractArgs({ contractAddress, functionName: 'transfer', args })),
          subInvocations: [],
        }),
      })];
    }));
    expect(more).toMatchObject({ ok: false, text: expect.stringContaining('signed trust and nothing else') });
  });

  it('are checked under every name the evidence gives them', () => {
    const { opening: tx } = evidence.transactions;
    expect(verifyEvidence({ transactions: { opening: tx, batch8: tx } }, [], readFrozen).map(({ key, ok }) => [key, ok])).toEqual([['opening', true], ['batch8', false]]);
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
