import { TransactionBuilder, type Transaction } from '@stellar/stellar-sdk';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { checkFrozen, readFrozen } from '../scripts/lib/frozen';
import { addressCode } from '../src/core/address-code';
import { TESTNET } from '../src/core/network';
import { decodeRegistrationToken } from '../src/core/token';
import type { RecordedRun } from '../src/site/recorded';
import { storyFacts } from '../src/site/story';

const run = JSON.parse(readFileSync(resolve(import.meta.dirname, '../src/site/recorded-run.json'), 'utf8')) as RecordedRun;
const facts = (recorded = run) => storyFacts(recorded, (hash) => checkFrozen(hash, readFrozen(hash)));
const ledger = (hash: string) => checkFrozen(hash, readFrozen(hash));

describe('the facts of the story', () => {
  const story = facts();

  it('are those of the recorded run', () => {
    expect(story).toMatchObject({ label: 'Values from the recorded run, 22 Dec 2026. Real testnet transactions, not live.', code: '1755', programme: 'HH-0001', amount: '37.42' });
    expect(story.received).toBe('12/22/2026, 2:52:02 PM');
    expect(story.effects).toEqual(['Account created', 'USDC trustline created', '37.42 USDC credited']);
    const recorded = JSON.stringify(run);
    for (const value of [story.code, story.programme, story.amount, story.received, story.token, story.address, story.refused.hash, story.paid.hash, story.claimHash]) {
      expect(recorded).toContain(value);
    }
  });

  it('agree with the key, the registration and the ledger', () => {
    expect(addressCode(story.address)).toBe(story.code);
    expect(decodeRegistrationToken(story.token, TESTNET.networkPassphrase).recipient).toBe(story.address);
    expect(ledger(story.refused.hash)).toMatchObject({ successful: false, resultCode: 'paymentNoDestination' });
    expect(story.refused.result).toBe('op_no_destination');
    // To the same address, seconds before the opening.
    const plain = TransactionBuilder.fromXDR(readFrozen(story.refused.hash).transaction.envelope_xdr, TESTNET.networkPassphrase) as Transaction;
    expect(plain.operations).toEqual([expect.objectContaining({ type: 'payment', destination: story.address })]);
    expect(Date.parse(story.receivedAt) - Date.parse(ledger(story.refused.hash).closedAt)).toBeLessThan(10_000);
    const paid = ledger(story.paid.hash);
    expect(paid.successful).toBe(true);
    expect(paid.payments).toEqual([{ to: story.address, amount: `${story.amount}00000` }]);
    expect(Date.parse(paid.closedAt)).toBe(Date.parse(story.receivedAt));
    expect(paid.effects.map((effect) => effect.type)).toEqual(expect.arrayContaining(['account_created', 'trustline_created']));
  });

  it('stop the build when the recording and the ledger differ', () => {
    const change = (from: string | RegExp, to: string) => JSON.parse(JSON.stringify(run).replaceAll(from, to)) as RecordedRun;
    expect(() => facts(change('>1755<', '>1756<'))).toThrow(/code/);
    expect(() => facts(change('37.42', '37.43'))).toThrow(/amount/);
    expect(() => facts(change('2026-12-22T11:52:02Z', '2026-12-22T11:52:03Z'))).toThrow(/time/);
    expect(() => facts(change(story.refused.hash, story.paid.hash))).toThrow();
    expect(() => facts(change('ask-code', 'other'))).toThrow(/code on the panel/);
  });
});
