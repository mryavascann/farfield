import { readFileSync } from 'node:fs';
import { Keypair, StrKey } from '@stellar/stellar-sdk/base';
import { describe, expect, it } from 'vitest';
import { addressCode } from '../src/core/address-code';
import { SimulationFailed } from '../src/core/disburser';
import { readHandoff } from '../src/core/handoff';
import { MAX_OPENINGS_PER_TX, splitBatches } from '../src/core/limits';
import { TESTNET, USDC, testnetConnectSources, toStroops } from '../src/core/network';
import { SETUP_STEPS, nextSetupStep, remainingSetupSeconds } from '../src/core/org-setup';
import { TxFailedError } from '../src/core/submit';
import { encodeRegistrationToken } from '../src/core/token';
import { signTrustAuthorization } from '../src/core/trust-auth';
import { explainError } from '../src/org/errors';
import {
  DEFAULT_AMOUNT,
  addRegistration,
  attestRegistration,
  checkRef,
  checkSelection,
  checkTrancheAmount,
  displayUsdc,
  fromHex,
  ledgerTime,
  mergeInbox,
  newOrgState,
  openingCapacity,
  parseOrgState,
  recordPayment,
  recordUnbind,
  setupComplete,
  shortAddress,
  toHex,
  type OrgState,
} from '../src/org/model';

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
    const other = await token(Keypair.random(), 2_000_000, StrKey.encodeContract(new Uint8Array(32)));
    expect(addRegistration(s, other.text, 'paste', NOW, CHECK).problem).toEqual({ kind: 'wrong-contract' });
  });

  it('replaces the token of a new registration but not of an attested one', async () => {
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

  it('gives a beneficiary number to one live registration only', async () => {
    const [a, b] = await Promise.all([token(), token()]);
    let s = addRegistration(org(), a.text, 'paste', NOW, CHECK).state;
    s = addRegistration(s, b.text, 'paste', NOW, CHECK).state;
    expect(checkRef(s, '  ', a.recipient)).toBe('empty');
    expect(checkRef(s, 'x'.repeat(65), a.recipient)).toBe('too-long');
    s = attestRegistration(s, a.recipient, { ref: ' HH-0042 ', ...attestation });
    expect(s.registrations[0]).toMatchObject({ status: 'attested', ref: 'HH-0042' });
    expect(checkRef(s, 'HH-0042', b.recipient)).toBe('in-use');
    expect(() => attestRegistration(s, b.recipient, { ref: 'HH-0042', ...attestation })).toThrow(/in-use/);
    expect(() => attestRegistration(s, a.recipient, { ref: 'HH-9', ...attestation })).toThrow();
    s = recordPayment(s, a.recipient, { kind: 'opening', hash: 'h', amount: '1.0000000', tranche: 1, at: NOW });
    expect(checkRef(s, 'HH-0042', b.recipient)).toBe('in-use');
    s = recordUnbind(s, a.recipient);
    expect(s.registrations[0]!.status).toBe('unbound');
    expect(checkRef(s, 'HH-0042', b.recipient)).toBeNull();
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
    expect(parseOrgState(JSON.stringify(broken))!.registrations).toEqual([]);
    expect(setupComplete(s)).toBe(false);
    expect(setupComplete({ ...s, setup: { ...s.setup, done: [...SETUP_STEPS] } })).toBe(true);
    expect(parseOrgState(JSON.stringify({ ...s, defaultAmount: 'abc' }))!.defaultAmount).toBe(DEFAULT_AMOUNT);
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
    expect(explainError(new SimulationFailed('enforce', 'HostError: Error(Contract, #1)')).text).toMatch(/already bound/);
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
