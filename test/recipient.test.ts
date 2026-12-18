import jsQR from 'jsqr';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { installNetworkGuard, qrToRgba } from '../scripts/insecure-context/checks';
import { addressCode } from '../src/core/address-code';
import { keypairFromMnemonic } from '../src/core/mnemonic';
import { LEDGERS_PER_DAY, TESTNET, USDC } from '../src/core/network';
import { decodeRegistrationToken, describeToken } from '../src/core/token';
import { summarizeAuthEntry } from '../src/core/trust-auth';
import { createRegistrationQr, createBackupQr, decodeBackup, encodeBackup } from '../src/recipient/backup';
import { createAidKey, createRegistration, readConfig } from '../src/recipient/registration';
import { initialState, transition } from '../src/recipient/state';
import { createRecipientStorage, CORRUPT_STORAGE_KEY, STORAGE_KEY } from '../src/recipient/storage';
import { strings } from '../src/recipient/strings';
import { backupCard } from '../src/recipient/view';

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
    expect(scanned?.data).toBe(`FFB1:${phrase.toUpperCase()}`);
    expect(decodeBackup(scanned!.data)).toBe(phrase);
  });

  it('shows the full derived secret in two lines on the HTML and saved cards', async () => {
    class Node {
      children: Node[] = [];
      textContent = '';
      src = '';
      isConnected = true;
      constructor(readonly tag: string) {}
      append(...children: Node[]) { this.children.push(...children); }
      prepend(...children: Node[]) { this.children.unshift(...children); }
      descendants(): Node[] { return [this, ...this.children.flatMap((child) => child.descendants())]; }
    }

    const drawn: { text: string; x: number; y: number; font: string }[] = [];
    const rectangles: { color: string; x: number; y: number; w: number; h: number }[] = [];
    const context = {
      font: '', fillStyle: '', scale() {}, strokeRect() {},
      measureText: (text: string) => ({ width: text.length * 9 }),
      fillText(text: string, x: number, y: number) { drawn.push({ text, x, y, font: this.font }); },
      fillRect(x: number, y: number, w: number, h: number) { rectangles.push({ color: this.fillStyle, x, y, w, h }); },
    };
    const canvas = {
      width: 0, height: 0, getContext: () => context,
      toBlob: (callback: BlobCallback, type: string) => callback(new Blob([], { type })),
    };
    let cardRemoved!: () => void;
    vi.stubGlobal('document', { createElement: (tag: string) => tag === 'canvas' ? canvas : new Node(tag) });
    vi.stubGlobal('MutationObserver', class {
      constructor(callback: () => void) { cardRemoved = callback; }
      observe() {}
      disconnect() {}
    });
    const guard = installNetworkGuard();
    try {
      const card = backupCard(phrase, addressCode(keypairFromMnemonic(phrase).publicKey())) as unknown as Node;
      const secret = keypairFromMnemonic(phrase).secret();
      const label = 'Secret key (for wallet apps)';
      const warning = 'Keep this private. Anyone with this card can take the money.';
      const nodes = card.descendants();
      const titleAt = nodes.findIndex((node) => node.textContent === label);
      const lines = nodes.slice(titleAt + 1, titleAt + 3);
      expect(titleAt).toBeGreaterThan(nodes.findIndex((node) => node.textContent === 'about'));
      expect(lines.map((node) => node.textContent.length)).toEqual([28, 28]);
      expect(lines.map((node) => node.textContent).join('')).toBe(secret);
      expect(nodes[titleAt + 3]?.textContent).toBe(warning);

      const labelAt = drawn.findIndex(({ text }) => text === label);
      const keyRows = drawn.slice(labelAt + 1, labelAt + 3);
      expect(labelAt).toBeGreaterThan(drawn.findIndex(({ text }) => text === 'about'));
      expect(keyRows.map(({ text }) => text)).toEqual([secret.slice(0, 28), secret.slice(28)]);
      for (const row of keyRows) {
        expect(row.font).toContain('monospace');
        expect(row.x + context.measureText(row.text).width).toBeLessThan(canvas.width / 2);
      }
      expect(keyRows[1]!.y).toBeGreaterThan(keyRows[0]!.y);
      expect(drawn.slice(labelAt + 3).map(({ text }) => text).join(' ')).toBe(warning);
      expect(canvas.height / 2).toBeGreaterThan(drawn.at(-1)!.y);

      const qr = createBackupQr(phrase);
      const cell = 4;
      const side = qr.getModuleCount();
      const qrLeft = (360 - side * cell) / 2;
      const expectedModules = [];
      for (let row = 0; row < side; row++) {
        for (let col = 0; col < side; col++) {
          if (qr.isDark(row, col)) expectedModules.push({ color: '#111', x: qrLeft + col * cell, y: 64 + row * cell, w: cell, h: cell });
        }
      }
      expect(rectangles[0]).toEqual({ color: '#fff', x: 0, y: 0, w: 360, h: canvas.height / 2 });
      expect(rectangles[1]).toMatchObject({ y: 0, h: 44 });
      expect(rectangles.filter(({ color }) => color === '#111')).toEqual(expectedModules);

      await vi.waitFor(() => expect(card.children[0]?.src).toMatch(/^blob:/));
      const url = card.children[0]!.src;
      expect(url).not.toContain(secret);
      expect(guard.attempts).toEqual([]);
      const revoke = vi.spyOn(URL, 'revokeObjectURL');
      try {
        card.isConnected = false;
        cardRemoved();
        expect(revoke).toHaveBeenCalledExactlyOnceWith(url);
      } finally {
        revoke.mockRestore();
      }
    } finally {
      guard.restore();
    }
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

describe('saved recipient integrity', () => {
  it('distinguishes missing and inaccessible storage', () => {
    expect(storageFixture().storage.status).toBe('missing');
    expect(createRecipientStorage(() => { throw new Error('denied'); }).status).toBe('unavailable');
  });

  it('preserves corrupt JSON in a separate slot and refuses creation over it', () => {
    const { adapter, values } = storageFixture();
    values.set(STORAGE_KEY, '{broken');
    const storage = createRecipientStorage(() => adapter);
    expect(storage.status).toBe('corrupt');
    expect(storage.save({ ...createAidKey(), backedUp: false })).toBe(false);
    expect(values.get(STORAGE_KEY)).toBe('{broken');
    expect(values.get(CORRUPT_STORAGE_KEY)).toBe('{broken');
  });

  it('rejects valid words for a different address and a token signed by another recipient', async () => {
    const { adapter, values } = storageFixture();
    const key = createAidKey();
    const other = createAidKey();
    const token = await createRegistration(other, config, config.referenceUnixSeconds);
    for (const record of [{ ...key, recipient: other.recipient }, { ...key, token }]) {
      values.set(STORAGE_KEY, JSON.stringify({ ...record, backedUp: true }));
      const storage = createRecipientStorage(() => adapter);
      expect(storage.status).toBe('corrupt');
      expect(storage.load()).toBeNull();
    }
  });

  it('rejects an offline configuration for a different network', () => {
    expect(() => readConfig(JSON.stringify({ ...config, networkPassphrase: 'other' }))).toThrow(/testnet/i);
  });
});
