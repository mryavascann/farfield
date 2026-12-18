import jsQR from 'jsqr';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { installNetworkGuard, qrToRgba } from '../scripts/insecure-context/checks';
import { addressCode } from '../src/core/address-code';
import { LEDGERS_PER_DAY, TESTNET, USDC } from '../src/core/network';
import { decodeRegistrationToken, describeToken } from '../src/core/token';
import { summarizeAuthEntry } from '../src/core/trust-auth';
import { createRegistrationQr, createBackupQr, decodeBackup, encodeBackup } from '../src/recipient/backup';
import { createAidKey, createRegistration } from '../src/recipient/registration';
import { initialState, transition } from '../src/recipient/state';
import { createRecipientStorage, STORAGE_KEY } from '../src/recipient/storage';
import { strings } from '../src/recipient/strings';

const phrase = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';
const config = {
  networkPassphrase: TESTNET.networkPassphrase,
  usdcSac: USDC.sac,
  referenceLedger: 1_000_000,
  referenceUnixSeconds: 1_700_000_000,
  programName: 'Aid Program',
  served: 'kiosk',
} as const;

function storageFixture() {
  const values = new Map<string, string>();
  const adapter = {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
    removeItem: (key: string) => values.delete(key),
  };
  return { values, adapter, storage: createRecipientStorage(() => adapter) };
}

describe('recipient state and storage', () => {
  it('requires backup confirmation, with a fresh unchecked box after reload', () => {
    const key = createAidKey();
    const welcome = initialState(null);
    const backup = transition(welcome, { type: 'create', ...key });
    expect(welcome.step).toBe('welcome');
    expect(backup.step).toBe('backup');
    expect(transition(backup, { type: 'continue' })).toBe(backup);
    expect(transition(backup, { type: 'signed', token: 'FF1.TEST' })).toBe(backup);

    const checked = transition(backup, { type: 'acknowledge', checked: true });
    expect(initialState(checked.record)).toEqual(backup);
    const registration = transition(checked, { type: 'continue' });
    expect(registration.step).toBe('registration');
    expect(registration.record?.backedUp).toBe(true);
    expect(transition(registration, { type: 'finish', at: '2026-12-18T00:00:00.000Z' })).toBe(registration);
  });

  it('resumes with the same phrase, address, and token and only resets on the second action', async () => {
    const { storage, adapter, values } = storageFixture();
    const key = createAidKey();
    const backup = transition(initialState(null), { type: 'create', ...key });
    storage.save(backup.record);
    expect(initialState(createRecipientStorage(() => adapter).load())).toEqual(backup);
    const registration = transition(transition(backup, { type: 'acknowledge', checked: true }), { type: 'continue' });
    const signed = await createRegistration(key, config, config.referenceUnixSeconds);
    const ready = transition(registration, { type: 'signed', token: signed });
    storage.save(ready.record);
    expect(initialState(createRecipientStorage(() => adapter).load())).toEqual(ready);
    const done = transition(ready, { type: 'finish', at: '2026-12-18T00:00:00.000Z' });
    storage.save(done.record);
    const reloaded = initialState(createRecipientStorage(() => adapter).load());
    expect(reloaded).toEqual(done);
    expect(reloaded.step).toBe('done');
    expect(transition(reloaded, { type: 'confirm-reset' })).toBe(reloaded);
    const pending = transition(reloaded, { type: 'request-reset' });
    expect(pending.record).toEqual(done.record);
    expect(transition(pending, { type: 'cancel-reset' })).toEqual(done);
    expect(values.has(STORAGE_KEY)).toBe(true);
    const reset = transition(pending, { type: 'confirm-reset' });
    storage.save(reset.record);
    expect(reset.step).toBe('welcome');
    expect(values.has(STORAGE_KEY)).toBe(false);
  });

  it('preserves the record in memory when storage access or writes fail', () => {
    const { adapter } = storageFixture();
    const deny = () => { throw new Error('Storage disabled'); };
    for (const storage of [createRecipientStorage(deny), createRecipientStorage(() => ({ ...adapter, setItem: deny }))]) {
      const record = { ...createAidKey(), backedUp: false };
      storage.save(record);
      expect(storage.persistent).toBe(false);
      expect(storage.load()).toEqual(record);
      storage.save(null);
      expect(storage.load()).toBeNull();
    }
  });
});

describe('backup and registration codes', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('encodes normalized words and accepts the prefix or plain words', () => {
    const text = encodeBackup(phrase);
    expect(text).toBe(`FFB1:${phrase.toUpperCase()}`);
    expect(decodeBackup(text)).toBe(phrase);
    expect(decodeBackup(` \t ${text.toLowerCase().replaceAll(' ', '  \n ')} `)).toBe(phrase);
    expect(decodeBackup(phrase.toUpperCase())).toBe(phrase);
  });

  it.each([
    '', `FFB2:${phrase}`, `FFB1:${phrase.replace('about', 'abandon')}`,
    'abandon '.repeat(23) + 'art', `${phrase} about`,
  ])('rejects an invalid backup: %s', (text) => {
    expect(() => decodeBackup(text)).toThrow();
    expect(() => encodeBackup(text)).toThrow();
  });

  it('scans the backup QR as alphanumeric with jsQR', () => {
    const { data, width, height } = qrToRgba(createBackupQr(phrase));
    const scanned = jsQR(data, width, height);
    expect(scanned?.chunks.map(({ type }) => type)).toEqual(['alphanumeric']);
    expect(decodeBackup(scanned!.data)).toBe(phrase);
  });

  it('generates and scans a token for only USDC trust without subtle or network access', async () => {
    const real = globalThis.crypto;
    vi.stubGlobal('crypto', { getRandomValues: real.getRandomValues.bind(real) });
    const guard = installNetworkGuard();
    try {
      const key = createAidKey();
      const token = await createRegistration(key, config, config.referenceUnixSeconds + 30);
      const { data, width, height } = qrToRgba(createRegistrationQr(token));
      const scanned = jsQR(data, width, height);
      expect(scanned?.data).toBe(token);
      expect(scanned?.chunks.map(({ type }) => type)).toEqual(['alphanumeric']);
      const decoded = decodeRegistrationToken(token, config.networkPassphrase);
      expect(decoded).toMatchObject({
        recipient: key.recipient, usdcSac: config.usdcSac,
        validUntilLedger: config.referenceLedger + 6 + 90 * LEDGERS_PER_DAY,
      });
      expect(summarizeAuthEntry(decoded.entry)).toMatchObject({
        args: [key.recipient], functionName: 'trust', subInvocations: 0, signed: true,
      });
      expect(describeToken(decoded)).toMatchObject({ signs: 'trust', amount: null, sender: null });
      expect(addressCode(decoded.recipient)).toMatch(/^\d{4}$/);
      expect(guard.attempts).toEqual([]);
    } finally {
      guard.restore();
    }
  });

  it('contains a non-empty English string for every label', () => {
    expect(Object.keys(strings.en).length).toBeGreaterThan(20);
    expect(Object.values(strings.en).filter((value) => !value.trim())).toEqual([]);
  });
});
