import { readFileSync } from 'node:fs';
import { Keypair, StrKey } from '@stellar/stellar-sdk/base';
import { describe, expect, it } from 'vitest';
import { addressCode } from '../src/core/address-code';
import { SimulationFailed } from '../src/core/disburser';
import { readHandoff } from '../src/core/handoff';
import { MAX_OPENINGS_PER_TX, splitBatches } from '../src/core/limits';
import { MAX_SIGNATURE_LEDGERS, TESTNET, USDC, testnetConnectSources, toStroops } from '../src/core/network';
import { SETUP_STEPS, nextSetupStep, remainingSetupSeconds } from '../src/core/org-setup';
import { TxFailedError } from '../src/core/submit';
import { encodeRegistrationToken } from '../src/core/token';
import { signTrustAuthorization } from '../src/core/trust-auth';
import { explainError } from '../src/org/errors';
import {
  addRegistration,
  attestRegistration,
  checkRef,
  programmeRef,
  checkSelection,
  checkTrancheAmount,
  displayUsdc,
  fromHex,
  latestPayment,
  ledgerTime,
  mergeInbox,
  newOrgState,
  openingCapacity,
  openStep,
  paymentTotal,
  parseOrgState,
  programmeNumbers,
  recordPayment,
  recordUnbind,
  setupComplete,
  shortAddress,
  toHex,
  type OrgState,
} from '../src/org/model';
import { batchTitle, copy, setupTransactionLabel, setupTransactionsSummary, trancheCount, validUntilLine } from '../src/org/strings';

const CHECK = { networkPassphrase: TESTNET.networkPassphrase, usdcSac: USDC.sac, currentLedger: 1_000 };
const NOW = '2026-12-18T12:00:00.000Z';

async function token(recipient = Keypair.random(), validUntilLedger = 2_000_000, usdcSac: string = USDC.sac) {
  const entry = await signTrustAuthorization({
    recipient, nonce: 7n, usdcSac, validUntilLedger, networkPassphrase: TESTNET.networkPassphrase,
  });
  return { text: encodeRegistrationToken(entry, TESTNET.networkPassphrase), recipient: recipient.publicKey() };
}

function org(): OrgState {
  return newOrgState({ admin: Keypair.random().secret(), sender: Keypair.random().secret(), officer: Keypair.random().secret() }, 'salt', NOW);
}

const attestation = { claimId: 'a'.repeat(64), attestation: 'b'.repeat(128), now: NOW };

describe('batch limit', () => {
  it('matches the measured largest batch', () => {
    const measured = JSON.parse(readFileSync(new URL('../docs/measurements/batch.json', import.meta.url), 'utf8')) as { largestPassingN: number };
    expect(MAX_OPENINGS_PER_TX).toBe(measured.largestPassingN);
  });

  it('splits 31 into 29 + 2 and keeps order', () => {
    const items = Array.from({ length: 31 }, (_, i) => i);
    const parts = splitBatches(items);
    expect(parts.map((p) => p.length)).toEqual([29, 2]);
    expect(parts.flat()).toEqual(items);
    expect(splitBatches([])).toEqual([]);
    expect(splitBatches([1, 2, 3], 29)).toEqual([[1, 2, 3]]);
    expect(() => splitBatches([1], 0)).toThrow();
  });
});

describe('setup steps', () => {
  it('resumes at the first missing step', () => {
    expect(nextSetupStep([])).toBe('fund-admin');
    expect(nextSetupStep(['fund-admin', 'fund-sender', 'buy-usdc'])).toBe('deploy');
    expect(nextSetupStep([...SETUP_STEPS])).toBeNull();
    expect(remainingSetupSeconds([...SETUP_STEPS])).toBe(0);
    expect(remainingSetupSeconds([])).toBeGreaterThan(remainingSetupSeconds(['fund-admin']));
  });

  it('lists every testnet service the page calls', () => {
    expect(testnetConnectSources()).toEqual([
      TESTNET.horizonUrl, TESTNET.rpcUrl, TESTNET.friendbotUrl,
      'https://testanchor.stellar.org', 'https://anchor-reference-server-testanchor.stellar.org',
    ]);
  });

  it('says on its first screen that signing up needs no signal', () => {
    expect(copy.startText).toMatch(/no signal/);
    expect(copy.startText.length).toBeLessThan(70);
  });

  it('has readable labels for all setup steps and emitted transaction IDs', () => {
    expect(Object.keys(copy.steps)).toEqual([...SETUP_STEPS]);
    expect(Object.values(copy.steps)).toEqual([
      'Fund the manager account', 'Fund the fee-paying sender account', 'Buy test USDC', 'Deploy the contract',
      'Fund the contract with XLM', 'Fund the contract with USDC', 'Register the field officer',
    ]);
    const transactions = {
      buyUsdc: 'Buy test USDC', deploy: 'Deploy the contract', uploadWasm: 'Upload the contract code',
      fundXlm: 'Fund the contract with XLM', fundUsdc: 'Fund the contract with USDC', setOfficer: 'Register the field officer',
    };
    for (const [id, label] of Object.entries(transactions)) expect(setupTransactionLabel(id)).toBe(label);
  });
});

describe('the words of the panel', () => {
  const said = (value: unknown): string[] => (typeof value === 'string' ? [value] : Object.values(value as object).flatMap(said));

  it('do not call the app itself a demo', () => {
    expect(said(copy).filter((text) => /demo/i.test(text))).toEqual([]);
    expect(copy.testnet).toBe('Test network');
  });

  it('name airplane mode only as a way to test it, never as something the person has to do', () => {
    const named = said(copy).filter((text) => /airplane/i.test(text));
    expect(named).toEqual([copy.testOffline]);
    expect(copy.testOffline).toMatch(/^To test it without a signal: /);
    expect(copy.pictures.hosted).toEqual(['Page opens', 'Works with no signal', 'A code appears']);
  });
});

describe('the three steps', () => {
  it('opens the step that has work in it', async () => {
    const [t, u] = [await token(), await token()];
    const initial = org();
    const received = addRegistration(initial, t.text, 'kiosk', NOW, CHECK).state;
    const attested = attestRegistration(received, t.recipient, { ref: 'HH-1', ...attestation });
    const paid = recordPayment(attested, t.recipient, { kind: 'opening', hash: 't', amount: '1.0000000', tranche: 1, at: NOW });

    expect(openStep(null)).toBe('register');
    expect(openStep(initial)).toBe('register');
    // A person can register, and be looked at, while the organisation is still being set up.
    expect(setupComplete(received)).toBe(false);
    expect(openStep(received)).toBe('approve');
    expect(openStep(attested)).toBe('pay');
    expect(openStep(addRegistration(attested, u.text, 'kiosk', NOW, CHECK).state), 'someone waits').toBe('approve');
    expect(openStep(paid)).toBe('pay');
    expect(openStep(recordUnbind(paid, t.recipient)), 'nobody left to pay').toBe('register');
  });

  it('knows who was paid last, together with everyone in the same payment', async () => {
    let s = org();
    const people = [await token(), await token(), await token()];
    for (const [i, t] of people.entries()) {
      s = addRegistration(s, t.text, 'paste', NOW, CHECK).state;
      s = attestRegistration(s, t.recipient, { ref: `HH-${i}`, ...attestation, claimId: String(i).repeat(64) });
    }
    expect(latestPayment(s)).toBeUndefined();
    const at = (minute: number) => `2026-12-18T12:0${minute}:00.000Z`;
    const pay = (i: number, hash: string, amount: string, minute: number, tranche = 1) => {
      s = recordPayment(s, people[i]!.recipient, { kind: tranche === 1 ? 'opening' : 'tranche', hash, amount, tranche, at: at(minute) });
    };
    const code = (i: number) => addressCode(people[i]!.recipient);
    pay(0, 'a', '37.42', 1);
    pay(1, 'b', '10', 2);
    pay(2, 'b', '2.5', 2);
    expect(latestPayment(s)).toEqual({ amount: toStroops('12.5'), codes: [code(1), code(2)] });
    expect(latestPayment(s, ['a', 'b']), 'one press, two transactions').toEqual({ amount: toStroops('49.92'), codes: [code(0), code(1), code(2)] });
    pay(0, 'c', '5', 3, 2);
    expect(latestPayment(s, ['a', 'b']), 'an older press').toEqual({ amount: toStroops('5'), codes: [code(0)] });
  });

  it('adds up what one press would pay, and only complete amounts', () => {
    expect(paymentTotal(['37.42'])).toBe('37.42');
    expect(paymentTotal(['37.42', '2.58', '10'])).toBe('50');
    for (const amounts of [[], [''], ['1,5'], ['37.42', '3.'], ['0'], ['-1']]) expect(paymentTotal(amounts)).toBeUndefined();
  });
});

describe('example programme numbers', () => {
  it('fills the next unused number, keeps what the officer typed and never repeats one', async () => {
    const [a, b, c] = [await token(), await token(), await token()];
    let s = org();
    for (const t of [a, b, c]) s = addRegistration(s, t.text, 'paste', NOW, CHECK).state;
    expect(programmeNumbers(s, {}, true)).toEqual({ [a.recipient]: 'HH-0001', [b.recipient]: 'HH-0002', [c.recipient]: 'HH-0003' });
    expect(programmeNumbers(s, { [a.recipient]: ' HH-0002 ', [b.recipient]: '' }, true)).toEqual({
      [a.recipient]: ' HH-0002 ', [b.recipient]: '', [c.recipient]: 'HH-0001',
    });
    s = attestRegistration(s, a.recipient, { ref: 'HH-0001', ...attestation });
    expect(programmeNumbers(s, {}, true)).toEqual({ [b.recipient]: 'HH-0002', [c.recipient]: 'HH-0003' });
    s = recordUnbind(recordPayment(s, a.recipient, { kind: 'opening', hash: 'c'.repeat(64), amount: '1', tranche: 1, at: NOW }), a.recipient);
    expect(programmeNumbers(s, {}, true)[b.recipient]).toBe('HH-0002');
  });

  it('keeps the number of a person who renews the registration, with or without examples', async () => {
    const person = Keypair.random();
    let s = addRegistration(org(), (await token(person)).text, 'paste', NOW, CHECK).state;
    s = attestRegistration(s, person.publicKey(), { ref: 'KZ-7781', ...attestation });
    s = addRegistration(s, (await token(person, 1_900_000)).text, 'paste', NOW, CHECK).state;
    expect(s.registrations[0]).toMatchObject({ status: 'received', ref: 'KZ-7781' });
    expect(s.registrations[0]).not.toHaveProperty('attestation');
    for (const examples of [true, false]) expect(programmeNumbers(s, {}, examples)).toEqual({ [person.publicKey()]: 'KZ-7781' });
    expect(parseOrgState(JSON.stringify(s))).toEqual(s);
  });

  it('offers no example where real people register', async () => {
    const t = await token();
    const s = addRegistration(org(), t.text, 'paste', NOW, CHECK).state;
    expect(programmeNumbers(s, {}, false)).toEqual({ [t.recipient]: '' });
  });
});

describe('organisation state', () => {
  it('adds a token once, with its address code, and refuses bad ones', async () => {
    const t = await token();
    let s = org();
    const first = addRegistration(s, t.text, 'paste', NOW, CHECK);
    expect(first.changed).toBe(true);
    expect(first.registration).toMatchObject({ recipient: t.recipient, addressCode: addressCode(t.recipient), status: 'received', source: 'paste' });
    s = first.state;
    const again = addRegistration(s, t.text, 'kiosk', NOW, CHECK);
    expect(again.changed).toBe(false);
    expect(again.problem?.kind).toBe('duplicate');

    expect(addRegistration(s, 'FF1.!!!', 'paste', NOW, CHECK).problem).toEqual({ kind: 'invalid', code: 'BAD_ENCODING' });
    expect(addRegistration(s, 'hello', 'paste', NOW, CHECK).problem).toEqual({ kind: 'invalid', code: 'BAD_PREFIX' });
    const expired = await token(Keypair.random(), 900);
    expect(addRegistration(s, expired.text, 'paste', NOW, CHECK).problem).toEqual({ kind: 'expired', validUntilLedger: 900 });
    // One nobody could send: the network refuses it, and with it everybody paid in the same transaction.
    const tooLong = await token(Keypair.random(), CHECK.currentLedger + MAX_SIGNATURE_LEDGERS + 1);
    expect(addRegistration(s, tooLong.text, 'kiosk', NOW, CHECK)).toMatchObject({ changed: false, problem: { kind: 'too-long' } });
    const longest = await token(Keypair.random(), CHECK.currentLedger + MAX_SIGNATURE_LEDGERS);
    expect(addRegistration(s, longest.text, 'kiosk', NOW, CHECK).changed).toBe(true);
    const other = await token(Keypair.random(), 2_000_000, StrKey.encodeContract(new Uint8Array(32)));
    expect(addRegistration(s, other.text, 'paste', NOW, CHECK).problem).toEqual({ kind: 'wrong-contract' });
  });

  it('replaces a registration and ignores its old token on kiosk replay', async () => {
    const key = Keypair.random();
    const a = await token(key);
    const entry = await signTrustAuthorization({ recipient: key, nonce: 8n, usdcSac: USDC.sac, validUntilLedger: 2_000_000, networkPassphrase: TESTNET.networkPassphrase });
    const b = encodeRegistrationToken(entry, TESTNET.networkPassphrase);
    let s = addRegistration(org(), a.text, 'kiosk', NOW, CHECK).state;
    const replaced = addRegistration(s, b, 'paste', NOW, CHECK);
    expect(replaced.changed).toBe(true);
    expect(replaced.state.registrations).toHaveLength(1);
    expect(replaced.state.registrations[0]!.token).toBe(b);
    s = attestRegistration(replaced.state, key.publicKey(), { ref: 'HH-1', ...attestation });
    expect(addRegistration(s, a.text, 'kiosk', NOW, CHECK).changed).toBe(false);
  });

  it('gives a programme number to one live registration only', async () => {
    const [a, b] = await Promise.all([token(), token()]);
    let s = addRegistration(org(), a.text, 'paste', NOW, CHECK).state;
    s = addRegistration(s, b.text, 'paste', NOW, CHECK).state;
    expect(checkRef(s, '  ', a.recipient)).toBe('empty');
    expect(checkRef(s, 'x'.repeat(65), a.recipient)).toBe('too-long');
    s = attestRegistration(s, a.recipient, { ref: ' HH-0042 ', ...attestation });
    expect(s.registrations[0]).toMatchObject({ status: 'attested', ref: 'HH-0042' });
    expect(checkRef(s, 'HH-0042', b.recipient)).toBe('in-use');
    expect(() => attestRegistration(s, b.recipient, { ref: 'HH-0042', ...attestation })).toThrow('programme number in-use');
    expect(() => attestRegistration(s, a.recipient, { ref: 'HH-9', ...attestation })).toThrow();
    s = recordPayment(s, a.recipient, { kind: 'opening', hash: 'h', amount: '1.0000000', tranche: 1, at: NOW });
    expect(checkRef(s, 'HH-0042', b.recipient)).toBe('in-use');
    s = recordUnbind(s, a.recipient);
    expect(s.registrations[0]!.status).toBe('unbound');
    expect(checkRef(s, 'HH-0042', b.recipient)).toBeNull();
  });

  it.each([
    ['small letters', 'hh-0042'], ['wide letters', 'ＨＨ-００４２'], ['a long dash', 'HH–0042'], ['a minus sign', 'HH−0042'],
    ['a dash that does not break', 'HH\u20110042'], ['a space that does not show', 'HH-\u200b0042'], ['a mark that does not show', 'HH-\u00ad0042'],
    ['a space', 'HH 0042'], ['a low line', 'HH_0042'], ['spaces around the dash', 'hh - 0042'],
  ])('takes a number written another way for the same number (%s)', async (_way, other) => {
    const [a, b] = await Promise.all([token(), token()]);
    let s = addRegistration(org(), a.text, 'paste', NOW, CHECK).state;
    s = addRegistration(s, b.text, 'paste', NOW, CHECK).state;
    s = attestRegistration(s, a.recipient, { ref: 'HH-0042', ...attestation });
    expect(checkRef(s, other, b.recipient)).toBe('in-use');
    expect(() => attestRegistration(s, b.recipient, { ref: other, ...attestation })).toThrow('programme number in-use');
    s = recordPayment(s, a.recipient, { kind: 'opening', hash: 'h', amount: '1.0000000', tranche: 1, at: NOW });
    expect(checkRef(s, other, b.recipient)).toBe('in-use');
    // The contract counts instalments under the first spelling, so whoever gets the freed number gets that one.
    s = recordUnbind(s, a.recipient);
    expect(checkRef(s, other, b.recipient)).toBeNull();
    expect(programmeRef(s, other)).toBe('HH-0042');
    expect(attestRegistration(s, b.recipient, { ref: other, ...attestation }).registrations[1]!.ref).toBe('HH-0042');
  });

  it('keeps different numbers apart, and a new number as it is written', async () => {
    const [a, b] = await Promise.all([token(), token()]);
    let s = addRegistration(org(), a.text, 'paste', NOW, CHECK).state;
    s = addRegistration(s, b.text, 'paste', NOW, CHECK).state;
    s = attestRegistration(s, a.recipient, { ref: 'hh-0042', ...attestation });
    expect(s.registrations[0]!.ref).toBe('hh-0042');
    for (const other of ['HH-0043', 'HH0042', 'HH-00-42', 'HH-0042-B', 'ĞH-0042']) {
      expect(checkRef(s, other, b.recipient), other).toBeNull();
      expect(programmeRef(s, other), other).toBe(other);
    }
    // An example is not offered where somebody holds that number in small letters.
    s = attestRegistration({ ...s, registrations: [{ ...s.registrations[0]!, status: 'received' }, s.registrations[1]!] }, a.recipient, { ref: 'hh-0001', ...attestation });
    expect(programmeNumbers(s, {}, true)[b.recipient]).toBe('HH-0002');
  });

  it('keeps numbers apart that differ in where they are divided', async () => {
    const [a, b] = await Promise.all([token(), token()]);
    let s = addRegistration(org(), a.text, 'paste', NOW, CHECK).state;
    s = addRegistration(s, b.text, 'paste', NOW, CHECK).state;
    s = attestRegistration(s, a.recipient, { ref: '1-23', ...attestation });
    for (const other of ['12-3', '12 3', '12_3', '123']) expect(checkRef(s, other, b.recipient), other).toBeNull();
    for (const same of ['1 23', '1_23']) expect(checkRef(s, same, b.recipient), same).toBe('in-use');
  });

  it('leaves what is already saved as it is, both spellings of a number included', async () => {
    const [a, b, c] = await Promise.all([token(), token(), token()]);
    let s = [a, b, c].reduce((all, t) => addRegistration(all, t.text, 'paste', NOW, CHECK).state, org());
    s = attestRegistration(s, a.recipient, { ref: 'HH-0042', ...attestation });
    const old = { ...s, registrations: [s.registrations[0]!, { ...s.registrations[1]!, ...s.registrations[0]!, token: b.text, recipient: b.recipient,
      addressCode: s.registrations[1]!.addressCode, ref: 'hh-0042', claimId: 'e'.repeat(64) }, s.registrations[2]!] };
    expect(parseOrgState(JSON.stringify(old))).toEqual(old);
    // Freed, each spelling still leads to its own instalments.
    const freed = { ...old, registrations: old.registrations.map((r) => (r.ref
      ? { ...r, status: 'unbound' as const, payments: [{ kind: 'opening' as const, hash: 'f'.repeat(64), amount: '1', tranche: 1, at: NOW }] } : r)) };
    for (const [typed, ref] of [['HH-0042', 'HH-0042'], ['hh-0042', 'hh-0042'], ['Hh-0042', 'HH-0042']]) expect(programmeRef(freed, typed!)).toBe(ref);
  });

  it('round-trips through storage and refuses damaged state', async () => {
    const t = await token();
    let s = addRegistration(org(), t.text, 'tab', NOW, CHECK).state;
    s = attestRegistration(s, t.recipient, { ref: 'HH-7', ...attestation });
    s = { ...s, setup: { done: ['fund-admin'], txs: { buyUsdc: 'c'.repeat(64) }, contractId: USDC.sac } };
    expect(parseOrgState(JSON.stringify(s))).toEqual(s);
    expect(parseOrgState(null)).toBeNull();
    expect(parseOrgState('{')).toBeNull();
    expect(parseOrgState(JSON.stringify({ ...s, keys: { ...s.keys, admin: 'nope' } }))).toBeNull();
    const broken = { ...s, registrations: [{ ...s.registrations[0], claimId: undefined }] };
    expect(parseOrgState(JSON.stringify(broken))).toBeNull();
    expect(setupComplete(s)).toBe(false);
    expect(setupComplete({ ...s, setup: { ...s.setup, done: [...SETUP_STEPS] } })).toBe(true);
    expect(parseOrgState(JSON.stringify({ ...s, defaultAmount: 'abc' }))).toBeNull();
  });

  it('merges the kiosk inbox without touching known registrations', async () => {
    const [a, b] = await Promise.all([token(), token()]);
    let s = addRegistration(org(), a.text, 'paste', NOW, CHECK).state;
    s = attestRegistration(s, a.recipient, { ref: 'HH-1', ...attestation });
    const merged = mergeInbox(s, [{ token: a.text }, { token: b.text }, { token: 'junk' }], NOW, CHECK);
    expect(merged.added).toBe(1);
    expect(merged.state.registrations.map((r) => [r.recipient, r.status, r.source])).toEqual([
      [a.recipient, 'attested', 'paste'], [b.recipient, 'received', 'kiosk'],
    ]);
  });
});

describe('amounts', () => {
  const funds = { usdc: toStroops('100'), xlm: toStroops('16'), firstTrancheCap: toStroops('250'), openingXlm: toStroops('1.6') };

  it.each([[0, '0 payments'], [1, '1 payment'], [2, '2 payments']])('formats %i payments', (count, text) => {
    expect(trancheCount(count)).toBe(text);
  });

  it('names batch sizes, setup transactions, expiry and amount format in plain words', () => {
    expect(batchTitle('sent', { index: 1, count: 1, size: 1 })).toBe('Transaction 1 of 1: 1 account opened');
    expect(batchTitle('progress', { index: 2, count: 3, size: 29 })).toBe('Transaction 2 of 3: 29 accounts');
    expect(setupTransactionsSummary(5)).toBe('What Start set up (5)');
    // Offline, the panel has no ledger reference: no "(about …)" placeholder that never fills in.
    expect(validUntilLine(7_874_646, undefined)).toBe('Valid until ledger 7874646');
    expect(validUntilLine(7_874_646, 'Mar 18, 2027')).toBe('Valid until ledger 7874646 (about Mar 18, 2027)');
    expect(copy.amountFormat).toMatch(/4\.5/);
    expect(copy.amountFormat).toMatch(/dot/);
  });

  it('refuses amounts above the first-tranche cap or the contract balance before sending', () => {
    expect(checkSelection([{ recipient: 'A', amount: '37.42' }], funds)).toMatchObject({ ok: true, total: toStroops('37.42') });
    expect(checkSelection([{ recipient: 'A', amount: '251' }], { ...funds, usdc: toStroops('1000') })).toMatchObject({ ok: false, problems: { A: 'cap' } });
    expect(checkSelection([{ recipient: 'A', amount: '0' }, { recipient: 'B', amount: '1.12345678' }], funds).problems).toEqual({ A: 'zero', B: 'format' });
    expect(checkSelection([{ recipient: 'A', amount: '60' }, { recipient: 'B', amount: '60' }], funds)).toMatchObject({ ok: false, overall: 'usdc' });
    expect(checkSelection([], funds)).toMatchObject({ ok: false, overall: 'empty' });
    const eleven = Array.from({ length: 11 }, (_, i) => ({ recipient: String(i), amount: '1' }));
    expect(checkSelection(eleven, funds)).toMatchObject({ ok: false, overall: 'xlm' });
    expect(checkTrancheAmount('5', toStroops('4'))).toBe('usdc');
    expect(checkTrancheAmount('300', toStroops('400'))).toBeNull();
    expect(checkTrancheAmount('-1', toStroops('4'))).toBe('format');
  });

  it('computes opening capacity and display values', () => {
    expect(openingCapacity(toStroops('16'), toStroops('1.6'))).toBe(10);
    expect(openingCapacity(toStroops('1.5'), toStroops('1.6'))).toBe(0);
    expect(openingCapacity(0n, 0n)).toBe(0);
    expect(displayUsdc(toStroops('37.42'))).toBe('37.42');
    expect(displayUsdc(toStroops('5'))).toBe('5');
    expect(shortAddress('GABCDEFGHIJKLMNOPQRSTUVWXYZ')).toBe('GABC…WXYZ');
    expect(toHex(fromHex('00ff10'))).toBe('00ff10');
    expect(() => fromHex('0')).toThrow();
    expect(ledgerTime(110, { ledger: 100, unixSeconds: 1_000 }).getTime()).toBe(1_050_000);
  });
});

describe('error explanations', () => {
  it('names contract errors and host conditions in plain words', () => {
    expect(explainError(new SimulationFailed('enforce', 'HostError: Error(Contract, #4)'))).toMatchObject({ name: 'WrongTranche' });
    expect(explainError(new SimulationFailed('enforce', 'HostError: Error(Contract, #1)')).text).toMatch(/programme number is already bound/);
    expect(explainError(new SimulationFailed('enforce', 'Error(Contract, #2)')).text).toContain('programme number');
    expect(explainError(new SimulationFailed('enforce', 'Error(Contract, #7)')).name).toBe('OfficerDailyCapExceeded');
    expect(explainError(new SimulationFailed('enforce', 'Error(Auth, ExistingValue) "nonce already exists for address"')).name).toBe('SignatureAlreadyUsed');
    expect(explainError(new SimulationFailed('record', 'signature has expired')).name).toBe('SignatureExpired');
    expect(explainError(new TxFailedError('transaction FAILED', 'f'.repeat(64)))).toMatchObject({ name: 'TransactionFailed', hash: 'f'.repeat(64) });
    expect(explainError(new TypeError('Failed to fetch')).name).toBe('NetworkError');
    expect(explainError(new Error('something odd\nmore'))).toEqual({ name: 'Error', text: 'something odd' });
  });
});

describe('tab handoff messages', () => {
  it('accepts only the expected shapes', async () => {
    const t = await token();
    expect(readHandoff({ type: 'registration', token: ` ${t.text} `, id: 'x1' })).toEqual({ type: 'registration', token: t.text, id: 'x1' });
    expect(readHandoff({ type: 'registration', token: 'FF1.short', id: 'x1' })).toBeNull();
    expect(readHandoff({ type: 'received', id: 'x1', addressCode: '0421' })).toEqual({ type: 'received', id: 'x1', addressCode: '0421' });
    expect(readHandoff({ type: 'received', id: 'x1', addressCode: '42' })).toBeNull();
    expect(readHandoff({ type: 'rejected', id: '' })).toBeNull();
    expect(readHandoff('nope')).toBeNull();
  });
});
