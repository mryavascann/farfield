import jsQR from 'jsqr';
import qrcode from 'qrcode-generator';
import { Keypair, TransactionBuilder } from '@stellar/stellar-sdk/base';
import { describe, expect, it, vi } from 'vitest';
import { addressCode } from '../src/core/address-code';
import { keypairFromMnemonic } from '../src/core/mnemonic';
import { TESTNET, USDC } from '../src/core/network';
import { encodeBackup } from '../src/recipient/backup';
import { CASH_OUT_TIMEOUT, cashOutCommand, initialCashOut, nextCashOut } from '../src/recipient/cash-out';
import { pageMode, readOnlineConfig } from '../src/recipient/config';
import { createHorizon, paymentError } from '../src/recipient/horizon';
import { buildMovePayment, validateMove } from '../src/recipient/move';
import type { CashOutPort } from '../src/recipient/ports';
import { findQr, type Pixels } from '../src/recipient/qr-scan';
import { nextRestore, type RestoreState } from '../src/recipient/restore';
import { copy } from '../src/recipient/strings';

const phrase = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';
const source = keypairFromMnemonic(phrase).publicKey();
const destination = Keypair.fromRawEd25519Seed(new Uint8Array(32).fill(1)).publicKey();
const asset = { code: USDC.code, issuer: USDC.issuer };
const hash = 'a'.repeat(64);

function screenshot(withQr: boolean): Pixels {
  const width = 1080;
  const height = 2400;
  const data = new Uint8ClampedArray(width * height * 4).fill(255);
  if (withQr) {
    const qr = qrcode(0, 'M');
    qr.addData(encodeBackup(phrase), 'Alphanumeric');
    qr.make();
    const cell = 3;
    for (let y = 0; y < qr.getModuleCount() * cell; y++) {
      for (let x = 0; x < qr.getModuleCount() * cell; x++) {
        if (!qr.isDark(Math.floor(y / cell), Math.floor(x / cell))) continue;
        const index = ((height - 130 + y) * width + width - 130 + x) * 4;
        data.fill(0, index, index + 3);
      }
    }
  }
  return { width, height, data };
}

describe('backup recovery', () => {
  it('finds a corner QR on the full screenshot and in a tile', () => {
    const image = screenshot(true);
    const full = vi.fn((pixels: Pixels) => jsQR(pixels.data, pixels.width, pixels.height)?.data ?? null);
    expect(findQr(image, full)).toBe(encodeBackup(phrase));
    expect(full).toHaveBeenCalledTimes(1);
    const tilesOnly = vi.fn((pixels: Pixels) => pixels.width < 1080 && pixels.height < 1200 ? full(pixels) : null);
    expect(findQr(image, tilesOnly)).toBe(encodeBackup(phrase));
    expect(tilesOnly.mock.calls[0]?.[0]).toBe(image);
  });

  it('returns null for an image without a QR', () => {
    expect(findQr(screenshot(false))).toBeNull();
  });

  const entry: RestoreState = { step: 'entry' };
  it.each(['image', 'camera', 'words'] as const)('recovers through %s and rejects a bad checksum', (method) => {
    const text = method === 'words' ? ` \n ${phrase.toUpperCase().replaceAll(' ', '   ')} ` : encodeBackup(phrase);
    const keep = { recipient: source, mnemonic: phrase, backedUp: true };
    expect(nextRestore(entry, { type: 'input', text, method }, null)).toEqual({ step: 'restored', record: keep, code: addressCode(source) });
    expect(nextRestore(entry, { type: 'input', method, text: phrase.replace('about', 'abandon') }, null)).toEqual({ step: 'entry', invalid: true });
  });

  it('requires both replacement steps and preserves metadata when restoring the same key', () => {
    const input = { type: 'input', text: phrase, method: 'words' } as const;
    const existing = { recipient: destination, mnemonic: 'legal winner thank year wave sausage worth useful legal winner thank yellow', backedUp: true, token: 'saved' };
    const warning = nextRestore(entry, input, existing);
    expect(warning.step).toBe('replace-warning');
    expect(nextRestore(warning, { type: 'confirm' }, existing)).toBe(warning);
    const confirm = nextRestore(warning, { type: 'review' }, existing);
    expect(confirm.step).toBe('replace-confirm');
    expect(nextRestore(confirm, { type: 'cancel' }, existing)).toEqual(entry);
    expect(nextRestore(confirm, { type: 'confirm' }, existing)).toMatchObject({ step: 'restored', record: { recipient: source, backedUp: true } });
    expect(nextRestore(entry, input, { ...existing, recipient: source })).toMatchObject({ step: 'restored', record: { token: 'saved' } });
  });
});

function accountBody(id = source) {
  return {
    account_id: id, sequence: '9007199254740994', subentry_count: 2, num_sponsored: 1, num_sponsoring: 0,
    balances: [
      { asset_type: 'native', balance: '1.6000000', selling_liabilities: '0.0500000' },
      { asset_type: 'credit_alphanum4', asset_code: USDC.code, asset_issuer: USDC.issuer, balance: '5.1234567', selling_liabilities: '1.0000000', buying_liabilities: '0.0000000', limit: '100.0000000', is_authorized: true },
      { asset_type: 'credit_alphanum4', asset_code: USDC.code, asset_issuer: destination, balance: '999.0000000' },
    ],
  };
}

describe('Horizon', () => {
  it('distinguishes a missing account, a parsed account, and a broken response', async () => {
    const fetch = vi.fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(new Response(null, { status: 404 }))
      .mockResolvedValueOnce(Response.json(accountBody()))
      .mockResolvedValueOnce(Response.json({ ...accountBody(), balances: null }));
    const horizon = createHorizon(TESTNET.horizonUrl, asset, fetch);
    await expect(horizon.account(source)).resolves.toBeNull();
    await expect(horizon.account(source)).resolves.toMatchObject({
      sequence: '9007199254740994', usdcBalance: 51_234_567n, availableUsdc: 41_234_567n,
      spendableXlm: 500_000n, canReceive: true,
    });
    await expect(horizon.account(source)).rejects.toThrow();
    expect(fetch).toHaveBeenCalledWith(`${TESTNET.horizonUrl}/accounts/${source}`, expect.objectContaining({ redirect: 'error', credentials: 'omit' }));
  });

  it('requests the newest ten payments, keeping only transfers of the configured asset', async () => {
    const row = { id: '3', type: 'payment', amount: '1.2000000', created_at: '2026-12-18T00:00:00Z', transaction_hash: hash,
      from: destination, to: source, asset_type: 'credit_alphanum4', asset_code: USDC.code, asset_issuer: USDC.issuer };
    const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValueOnce(Response.json({ _embedded: { records: [
      row, { ...row, id: '2', from: source, to: destination }, { ...row, asset_issuer: destination }, { type: 'create_account' },
    ] } })).mockResolvedValueOnce(Response.json({ _embedded: { records: [ { ...row, amount: 'wrong' } ] } }));
    const horizon = createHorizon(TESTNET.horizonUrl, asset, fetch);
    await expect(horizon.payments(source)).resolves.toEqual([
      { id: '3', direction: 'received', amount: '1.2000000', date: row.created_at, hash },
      { id: '2', direction: 'sent', amount: '1.2000000', date: row.created_at, hash },
    ]);
    await expect(horizon.payments(source)).rejects.toThrow();
    expect(fetch.mock.calls[0]?.[0]).toBe(`${TESTNET.horizonUrl}/accounts/${source}/payments?order=desc&limit=10`);
  });

  it('posts only a signed envelope and maps Horizon errors without using server text', async () => {
    const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValueOnce(Response.json({ hash }))
      .mockResolvedValueOnce(Response.json({ title: 'Untrusted title', extras: { result_codes: { transaction: 'tx_failed', operations: ['op_no_trust'] } } }, { status: 400 }));
    const horizon = createHorizon(TESTNET.horizonUrl, asset, fetch);
    await expect(horizon.submit('some+base64=')).resolves.toBe(hash);
    await expect(horizon.submit('again')).rejects.toThrow(copy.paymentNoTrust);
    expect(fetch).toHaveBeenCalledWith(`${TESTNET.horizonUrl}/transactions`, expect.objectContaining({ method: 'POST', body: 'tx=some%2Bbase64%3D' }));
  });

  it('includes the first USDC payment when Horizon reports it as a contract balance change', async () => {
    const created_at = '2026-12-18T00:00:00Z';
    const transfer = { type: 'transfer', from: 'C…', to: source, asset_type: 'credit_alphanum4', asset_code: USDC.code, asset_issuer: USDC.issuer };
    const row = { id: '4', type: 'invoke_host_function', created_at, transaction_hash: hash, asset_balance_changes: [
      { ...transfer, amount: '5.5000000' }, { ...transfer, to: destination, amount: '2.0000000' },
      { ...transfer, asset_type: 'native', amount: '1.6000000' },
    ] };
    const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(Response.json({ _embedded: { records: [row] } }));
    await expect(createHorizon(TESTNET.horizonUrl, asset, fetch).payments(source)).resolves.toEqual([
      { id: '4:0', direction: 'received', amount: '5.5000000', date: created_at, hash },
    ]);
  });

  it.each([
    ['op_no_trust', copy.paymentNoTrust], ['op_underfunded', copy.paymentUnderfunded],
    ['tx_bad_seq', copy.paymentBadSequence], ['tx_insufficient_fee', copy.paymentFee], ['unknown', copy.paymentFailed],
  ])('maps %s to readable copy', (code, message) => {
    expect(paymentError({ extras: { result_codes: { transaction: code } } })).toBe(message);
  });
});

describe('Move', () => {
  const draft = { source, destination, amount: '2.125', memo: 'hello', availableUsdc: 51_234_567n, spendableXlm: 100n,
    target: { canReceive: true, receiveCapacity: 51_234_567n } };
  it.each([
    [{ destination: 'bad' }, 'address'], [{ destination: source }, 'self'], [{ target: null }, 'missing'],
    [{ target: { canReceive: false, receiveCapacity: 100_000_000n } }, 'noTrust'],
    [{ target: { canReceive: true, receiveCapacity: 1n } }, 'capacity'],
    [{ amount: '6' }, 'balance'], [{ amount: '0' }, 'amount'], [{ amount: '-1' }, 'amount'],
    [{ amount: '0.00000001' }, 'amount'], [{ spendableXlm: 99n }, 'fee'], [{ memo: 'é'.repeat(15) }, 'memo'],
  ] as const)('rejects %o as %s', (patch, error) => {
    expect(validateMove({ ...draft, ...patch })).toBe(error);
  });

  it('accepts Max, a 28-byte memo, and exactly the minimum fee', () => {
    expect(validateMove({ ...draft, amount: '5.1234567', memo: 'é'.repeat(14) })).toBeNull();
  });

  it('round-trips an unsigned one-operation payment with a 120-second time bound', () => {
    const sequence = '9007199254740994';
    const before = Math.floor(Date.now() / 1000);
    const tx = buildMovePayment({ ...draft, sequence, usdc: asset, networkPassphrase: TESTNET.networkPassphrase });
    const parsed = TransactionBuilder.fromXDR(tx.toXDR(), TESTNET.networkPassphrase);
    expect(parsed).toMatchObject({ source, sequence: '9007199254740995', fee: '100', signatures: [], memo: { type: 'text' }, operations: [
      { type: 'payment', destination, amount: '2.1250000', asset },
    ] });
    expect(new TextDecoder().decode(tx.memo.value as Uint8Array)).toBe('hello');
    expect(Number(tx.timeBounds?.maxTime)).toBeGreaterThanOrEqual(before + 120);
    expect(Number(tx.timeBounds?.maxTime)).toBeLessThanOrEqual(Math.floor(Date.now() / 1000) + 120);
  });

  it.each([['id', '18446744073709551615'], ['hash', 'ab'.repeat(32)]] as const)('builds an anchor %s memo', (type, value) => {
    const tx = buildMovePayment({ ...draft, memo: { type, value }, sequence: '12', usdc: asset, networkPassphrase: TESTNET.networkPassphrase });
    const parsed = TransactionBuilder.fromXDR(tx.toXDR(), TESTNET.networkPassphrase);
    expect(parsed).toMatchObject({ memo: { type } });
    expect(type === 'id' ? tx.memo.value?.toString() : Buffer.from(tx.memo.value as Uint8Array).toString('hex')).toBe(value);
  });
});

describe('Cash out', () => {
  const payment = { destination, amount: '5', memo: '123', memoType: 'id' } as const;
  const begin = { type: 'start', amount: '5', now: 0, minimum: 10_000_000n, maximum: 100_000_000n } as const;
  const opened = { id: 'withdrawal', interactiveUrl: 'https://anchor.example/withdrawal' };
  const launch = () => nextCashOut(initialCashOut, begin);
  const open = () => nextCashOut(launch(), { type: 'started', result: opened, now: 100 });

  it('runs the port, confirms its payment, and polls through completion', async () => {
    const port: CashOutPort = { start: vi.fn(async () => opened), status: vi.fn(async () => ({ status: 'pending_user_transfer_start', payment })) };
    const starting = launch();
    const secret = keypairFromMnemonic(phrase).secret();
    expect(nextCashOut(starting, begin)).toBe(starting);
    const startResult = await cashOutCommand(port, starting, () => secret, () => 100);
    expect(port.start).toHaveBeenCalledExactlyOnceWith({ secretKey: secret, amount: '5' });
    const waiting = nextCashOut(starting, startResult!);
    expect(waiting.step).toBe('waiting');
    expect(nextCashOut(waiting, { type: 'tick', now: 5099 })).toBe(waiting);
    const polling = nextCashOut(waiting, { type: 'tick', now: 5100 });
    const status = await cashOutCommand(port, polling, () => secret, () => 5100);
    expect(port.status).toHaveBeenCalledExactlyOnceWith(opened.id);
    const confirm = nextCashOut(polling, status!);
    expect(confirm).toMatchObject({ step: 'confirm', payment });
    const sending = nextCashOut(confirm, { type: 'send', now: 5150 });
    expect(nextCashOut(sending, { type: 'send', now: 5150 })).toBe(sending);
    const submitted = nextCashOut(sending, { type: 'submitted', hash, now: 5200 });
    const following = nextCashOut(submitted, { type: 'tick', now: 10200 });
    const pending = nextCashOut(following, { type: 'status', result: { status: 'pending_user_transfer_start', payment }, now: 10200 });
    expect(pending).toMatchObject({ step: 'waiting', hash });
    const finalPoll = nextCashOut(pending, { type: 'tick', now: 15200 });
    expect(nextCashOut(finalPoll, { type: 'status', result: { status: 'completed', amountOut: '4.9' }, now: 15200 }))
      .toEqual({ step: 'completed', amountOut: '4.9', hash });
  });

  it('times out a pending request, supports cancelling, and keeps late responses out', () => {
    const waiting = open();
    expect(nextCashOut(launch(), { type: 'tick', now: CASH_OUT_TIMEOUT })).toMatchObject({ step: 'failed', error: 'timeout' });
    expect(nextCashOut(waiting, { type: 'tick', now: CASH_OUT_TIMEOUT })).toMatchObject({ step: 'failed', error: 'timeout' });
    const cancelled = nextCashOut(waiting, { type: 'cancel' });
    expect(cancelled).toEqual({ step: 'cancelled' });
    expect(nextCashOut(cancelled, { type: 'started', result: opened, now: 200 })).toBe(cancelled);
  });

  it.each(['error', 'expired', 'refunded'] as const)('handles a terminal %s status', (error) => {
    const polling = nextCashOut(open(), { type: 'tick', now: 5100 });
    expect(nextCashOut(polling, { type: 'status', result: { status: error }, now: 5100 })).toEqual({ step: 'failed', error });
  });

  it('retries a failed status request without opening another withdrawal', () => {
    const polling = nextCashOut(open(), { type: 'tick', now: 5100 });
    const retry = nextCashOut(polling, { type: 'port-failed', now: 5200 });
    expect(retry).toMatchObject({ step: 'waiting', id: opened.id, retrying: true, nextPoll: 10200 });
    expect(nextCashOut(retry, begin)).toBe(retry);
    expect(nextCashOut(retry, { type: 'tick', now: 10200 })).toMatchObject({ step: 'polling', id: opened.id });
  });

  it('rejects amounts outside the configured range and unsafe interactive URLs', () => {
    expect(nextCashOut(initialCashOut, { ...begin, amount: '10.01' })).toEqual({ step: 'entry', invalid: true });
    expect(nextCashOut(launch(), { type: 'started', result: { ...opened, interactiveUrl: 'javascript:alert(1)' }, now: 0 }))
      .toEqual({ step: 'failed', error: 'anchor' });
  });
});

describe('online availability', () => {
  it('gates every online entry point on a secure context', () => {
    expect(pageMode(false, null)).toBe('offline');
    expect(pageMode(false, { backedUp: true })).toBe('offline');
    expect(pageMode(true, null)).toBe('welcome');
    expect(pageMode(true, { backedUp: false })).toBe('account');
  });

  it('uses testnet defaults only with absent configuration and validates optional URLs', () => {
    expect(readOnlineConfig(null)).toMatchObject({ horizonUrl: TESTNET.horizonUrl, usdcAssetCode: 'USDC', usdcIssuer: USDC.issuer, explorerTxUrl: TESTNET.explorerTxBase });
    expect(readOnlineConfig({ served: 'hosted' })).toMatchObject({ usdcAssetCode: 'USDC', horizonUrl: undefined, usdcIssuer: undefined });
    expect(readOnlineConfig({ horizonUrl: 'http://192.168.1.2', explorerTxUrl: 'javascript:alert(1)' })).toMatchObject({ horizonUrl: undefined, explorerTxUrl: undefined });
  });
});
