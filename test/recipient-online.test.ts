import { decodeRegistrationToken, encodeRegistrationToken } from '../src/core/token';
import { signTrustAuthorization } from '../src/core/trust-auth';
import jsQR from 'jsqr';
import qrcode from 'qrcode-generator';
import { Keypair, TransactionBuilder } from '@stellar/stellar-sdk/base';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { addressCode } from '../src/core/address-code';
import { validUntilLedger } from '../src/core/expiry';
import { openHandoff, type HandoffMessage } from '../src/core/handoff';
import { keypairFromMnemonic } from '../src/core/mnemonic';
import { TESTNET, USDC } from '../src/core/network';
import { qrToRgba } from '../scripts/insecure-context/checks';
import { checkToken } from '../src/org/model';
import { createRegistrationQr, encodeBackup, QR_MARGIN_MODULES } from '../src/recipient/backup';
import { CASH_OUT_TIMEOUT, cashOutCommand, initialCashOut, nextCashOut } from '../src/recipient/cash-out';
import { pageMode, readOnlineConfig } from '../src/recipient/config';
import { createHorizon, paymentError } from '../src/recipient/horizon';
import { buildMovePayment, validateMove } from '../src/recipient/move';
import { drawOnline } from '../src/recipient/online-view';
import { startOnline } from '../src/recipient/online';
import type { CashOutPort } from '../src/recipient/ports';
import { findQr, readQrFrame, type Pixels } from '../src/recipient/qr-scan';
import { nextRestore, type RestoreState } from '../src/recipient/restore';
import { initialState } from '../src/recipient/state';
import { copy, fill, strings } from '../src/recipient/strings';
import { drawPage } from '../src/recipient/view';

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
    const preview = nextRestore(entry, { type: 'input', text, method }, null);
    expect(preview).toEqual({ step: 'replace-confirm', record: keep, code: addressCode(source) });
    expect(nextRestore(preview, { type: 'confirm' }, null)).toEqual({ step: 'restored', record: keep, code: addressCode(source) });
    expect(nextRestore(entry, { type: 'input', method, text: phrase.replace('about', 'abandon') }, null)).toEqual({ step: 'entry', invalid: true });
  });

  it('requires both replacement steps and preserves metadata when restoring the same key', () => {
    const input = { type: 'input', text: phrase, method: 'words' } as const;
    const existing = { recipient: destination, mnemonic: 'legal winner thank year wave sausage worth useful legal winner thank yellow', backedUp: true, token: 'saved' };
    const warning = nextRestore(entry, input, existing);
    expect(warning.step).toBe('replace-warning');
    expect(nextRestore(warning, { type: 'confirm' }, existing)).toBe(warning);
    const confirm = nextRestore(warning, { type: 'review' }, existing);
    expect(confirm).toMatchObject({ step: 'replace-confirm', record: { recipient: source }, code: addressCode(source) });
    expect(nextRestore(confirm, { type: 'cancel' }, existing)).toEqual(entry);
    expect(nextRestore(confirm, { type: 'confirm' }, existing)).toMatchObject({ step: 'restored', record: { recipient: source, backedUp: true } });
    expect(nextRestore(entry, input, { ...existing, recipient: source })).toMatchObject({ step: 'replace-confirm', record: { token: 'saved' } });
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
    target: { canReceive: true, receiveCapacity: 51_234_567n, spendableXlm: 0n } };
  it.each([
    [{ destination: 'bad' }, 'address'], [{ destination: source }, 'self'], [{ target: null }, 'missing'],
    [{ target: { ...draft.target, canReceive: false } }, 'noTrust'],
    [{ target: { ...draft.target, receiveCapacity: 1n } }, 'capacity'],
    [{ amount: '6' }, 'balance'], [{ amount: '0' }, 'amount'], [{ amount: '-1' }, 'amount'],
    [{ amount: '0.00000001' }, 'amount'], [{ spendableXlm: 99n }, 'fee'], [{ memo: 'é'.repeat(15) }, 'memo'],
  ] as const)('rejects %o as %s', (patch, error) => {
    expect(validateMove({ ...draft, ...patch })).toBe(error);
  });

  it('accepts Max, a 28-byte memo, and exactly the minimum fee', () => {
    expect(validateMove({ ...draft, amount: '5.1234567', memo: 'é'.repeat(14) })).toEqual({ shareFees: false });
  });

  it('round-trips an unsigned one-operation payment with a 120-second time bound', () => {
    const sequence = '9007199254740994';
    const before = Math.floor(Date.now() / 1000);
    const tx = buildMovePayment({ ...draft, sequence, shareFees: false, usdc: asset, networkPassphrase: TESTNET.networkPassphrase });
    const parsed = TransactionBuilder.fromXDR(tx.toXDR(), TESTNET.networkPassphrase);
    expect(parsed).toMatchObject({ source, sequence: '9007199254740995', fee: '100', signatures: [], memo: { type: 'text' }, operations: [
      { type: 'payment', destination, amount: '2.1250000', asset },
    ] });
    expect(new TextDecoder().decode(tx.memo.value as Uint8Array)).toBe('hello');
    expect(Number(tx.timeBounds?.maxTime)).toBeGreaterThanOrEqual(before + 120);
    expect(Number(tx.timeBounds?.maxTime)).toBeLessThanOrEqual(Math.floor(Date.now() / 1000) + 120);
  });

  it.each([
    [49_999n, 300_200n, true], [50_000n, 300_200n, false],
    [0n, 300_199n, false], [0n, 100_200n, false],
  ])('plans sharing for %s target stroops and %s source stroops: %s', (targetXlm, spendableXlm, shareFees) => {
    expect(validateMove({ ...draft, spendableXlm, target: { ...draft.target, spendableXlm: targetXlm } }))
      .toEqual({ shareFees });
  });

  it('round-trips one USDC payment and one native XLM payment to the same address', () => {
    const payment = { ...draft, sequence: '12', shareFees: true };
    const tx = buildMovePayment({ ...payment, usdc: asset, networkPassphrase: TESTNET.networkPassphrase });
    const parsed = TransactionBuilder.fromXDR(tx.toXDR(), TESTNET.networkPassphrase);
    expect(parsed.fee).toBe('200');
    expect(parsed.operations).toMatchObject([
      { type: 'payment', destination, amount: '2.1250000', asset },
      { type: 'payment', destination, amount: '0.0100000' },
    ]);
    const share = parsed.operations[1];
    expect(share?.type === 'payment' && share.asset.isNative()).toBe(true);
  });

  it.each([['id', '18446744073709551615'], ['hash', 'ab'.repeat(32)]] as const)('builds an anchor %s memo', (type, value) => {
    const tx = buildMovePayment({ ...draft, memo: { type, value }, sequence: '12', shareFees: false, usdc: asset, networkPassphrase: TESTNET.networkPassphrase });
    const parsed = TransactionBuilder.fromXDR(tx.toXDR(), TESTNET.networkPassphrase);
    expect(parsed).toMatchObject({ memo: { type } });
    expect(type === 'id' ? tx.memo.value?.toString() : Buffer.from(tx.memo.value as Uint8Array).toString('hex')).toBe(value);
  });
});

/** What the pointer is at, by its words. The pointer itself has tests of its own. */
const pointing = vi.hoisted(() => ({ at: undefined as string | undefined, step: undefined as string | undefined, label: undefined as string | undefined }));
vi.mock('../src/shared/pointer', () => ({
  pointAt(target: unknown, options: { step?: string; label?: string } = {}) {
    Object.assign(pointing, { at: (target as TestElement).text, step: options.step, label: options.label });
  },
  stopPointing() { Object.assign(pointing, { at: undefined, step: undefined, label: undefined }); },
}));

class TestElement extends EventTarget {
  src = '';
  className = '';
  /** The two selectors of `showWhereToPress`. */
  querySelector(selector: string): TestElement | null {
    const inside = (name: string) => (node: TestElement) => node.className.split(' ').includes(name);
    if (selector === '.primary:not(:disabled)') return this.find((node) => inside('primary')(node) && !node.disabled) ?? null;
    if (selector === '.confirm-check input:not(:checked)') return this.find(inside('confirm-check'))?.find((node) => node.tag === 'input' && !node.checked) ?? null;
    throw new Error(`unexpected selector ${selector}`);
  }
  closest(tag: string): TestElement | null { return this.tag === tag ? this : this.parent?.closest(tag) ?? null; }
  open = false;
  querySelectorAll(tag: string) { return this.elements().filter((node) => node.tag === tag); }
  dir = '';
  type = '';
  value = '';
  checked = false;
  disabled = false;
  textContent = '';
  private parent?: TestElement;
  private children: (TestElement | string)[] = [];

  constructor(readonly tag: string) { super(); }
  elements(): TestElement[] {
    return [this, ...this.children.flatMap((child) => typeof child === 'string' ? [] : child.elements())];
  }
  get childElementCount() { return this.children.filter((child) => typeof child !== 'string').length; }
  get text(): string { return [this.textContent, ...this.children.map((child) => typeof child === 'string' ? child : child.text)].join(''); }
  append(...children: (TestElement | string)[]) { this.insertAt(this.children.length, children); }
  prepend(...children: (TestElement | string)[]) { this.insertAt(0, children); }
  before(...children: (TestElement | string)[]) { this.parent?.insertAt(this.parent.children.indexOf(this), children); }
  after(...children: (TestElement | string)[]) { this.parent?.insertAt(this.parent.children.indexOf(this) + 1, children); }
  replaceChildren(...children: TestElement[]) { this.children = []; this.append(...children); }
  setAttribute() {}
  focus() {}
  find(predicate: (node: TestElement) => boolean): TestElement | undefined {
    if (predicate(this)) return this;
    for (const child of this.children) {
      const match = typeof child !== 'string' && child.find(predicate);
      if (match) return match;
    }
  }

  private insertAt(index: number, children: (TestElement | string)[]) {
    for (const child of children) if (typeof child !== 'string') child.parent = this;
    this.children.splice(index, 0, ...children);
  }
}

/** Timers of the pages a test opened. An open account page keeps reading its balance until these stop. */
const timers = new Set<ReturnType<typeof setTimeout>>();
const pageTimers = {
  setTimeout(run: () => void, delay: number) {
    const timer = setTimeout(run, delay);
    timers.add(timer);
    return timer;
  },
  clearTimeout: (timer: ReturnType<typeof setTimeout>) => clearTimeout(timer),
};
afterEach(() => {
  for (const timer of timers) clearTimeout(timer);
  timers.clear();
});

function selectLanguage(root: TestElement, language: keyof typeof strings) {
  const select = root.find((node) => node.tag === 'select')!;
  select.value = language;
  select.dispatchEvent(new Event('change'));
}

describe('recipient page layout', () => {
  afterEach(() => vi.unstubAllGlobals());

  function page() {
    vi.stubGlobal('document', { createElement: (tag: string) => new TestElement(tag) });
    const root = new TestElement('main');
    return { root, element: root as unknown as HTMLElement };
  }

  it.each(['offline', 'online'])('puts the %s registration token inside What I signed', (mode) => {
    const { root, element } = page();
    const token = 'FF1.' + 'A'.repeat(232);
    const registration = { token, code: '0421' };
    if (mode === 'offline') {
      drawPage(element, {
        config: { networkPassphrase: TESTNET.networkPassphrase, usdcSac: USDC.sac, programName: 'Farfield', referenceLedger: 1, referenceUnixSeconds: 1, served: 'kiosk' },
        state: { ...initialState(null), step: 'registration' },
        registration: { ...registration, description: { signs: 'trust', amount: null, sender: null } },
        delivery: 'idle', persistent: true, retryPreparation: false,
      }, { dispatch() {}, create() {}, retryPreparation() {}, retrySend() {} }, false);
    } else {
      drawOnline(element, {
        screen: { step: 'account' }, account: { step: 'unopened' }, record: null,
        config: readOnlineConfig(null), persistent: true, cashEnabled: false,
        registration: { ...registration, step: 'ready', handoff: 'idle' },
      }, () => {}, false);
    }
    const details = root.find((node) => node.tag === 'details')!;
    expect(details.find((node) => node.tag === 'summary')?.textContent).toBe('What I signed');
    const tokens = root.elements().filter((node) => node.textContent === token);
    expect(tokens).toHaveLength(1);
    expect(tokens[0]?.dir).toBe('ltr');
    for (const tag of ['strong', 'img']) expect(root.find((node) => node.tag === tag)?.dir).toBe('ltr');
    expect(details.elements()).toContain(tokens[0]);
  });

  it('lists received and sent amounts the way it shows the balance, without trailing zeros', () => {
    const { root, element } = page();
    const balance = { sequence: '1', usdcBalance: 62_500_000n, availableUsdc: 62_500_000n, spendableXlm: 1_000_000n, canReceive: true, receiveCapacity: 1n };
    drawOnline(element, {
      screen: { step: 'account' },
      account: { step: 'ready', balance, payments: [
        { id: '2', direction: 'sent', amount: '0.5000000', date: '2026-12-18T00:00:00Z', hash },
        { id: '1', direction: 'received', amount: '10.0000000', date: '2026-12-18T00:00:00Z', hash },
      ] },
      record: null, config: readOnlineConfig({ horizonUrl: TESTNET.horizonUrl, usdcIssuer: USDC.issuer }), persistent: true, cashEnabled: false,
    }, () => {}, false);
    const amounts = root.elements().filter((node) => node.tag === 'span').map((node) => node.text);
    expect(amounts).toEqual(['Sent 0.5 USDC', 'Received 10 USDC']);
    expect(root.text).toContain('6.25 USDC');
  });

  const restoredRecord = { recipient: source, mnemonic: phrase, backedUp: true };
  const restoreSteps: RestoreState[] = [
    { step: 'entry' }, { step: 'replace-warning', record: restoredRecord, code: addressCode(source) }, { step: 'replace-confirm', record: restoredRecord, code: addressCode(source) },
  ];
  it.each(restoreSteps)('puts Cancel after the primary restore action on $step', (restore) => {
    const { root, element } = page();
    drawOnline(element, {
      screen: { step: 'restore', restore }, account: { step: 'unavailable' }, record: null,
      config: readOnlineConfig(null), persistent: true, cashEnabled: false,
    }, () => {}, false);
    expect(root.find((node) => node.tag === 'section')?.elements().filter((node) => node.tag === 'button').at(-1)?.textContent).toBe('Cancel');
  });
});

async function openOnline(sourceBalance = '1.6', targetBalance = '1.5', port?: CashOutPort) {
  vi.stubGlobal('navigator', { languages: ['en'] });
  const root = new TestElement('main');
  const nativeBalances = new Map([[source, sourceBalance], [destination, targetBalance]]);
  const submitted: string[] = [];
  const fetch = vi.fn<typeof globalThis.fetch>(async (input, init) => {
    const path = new URL(String(input)).pathname;
    if (path === '/transactions') {
      submitted.push(new URLSearchParams(String(init?.body)).get('tx')!);
      return Response.json({ hash });
    }
    if (path.endsWith('/payments')) return Response.json({ _embedded: { records: [] } });
    const id = path.slice('/accounts/'.length);
    const balance = nativeBalances.get(id);
    if (!balance) throw new Error(`Unexpected request ${path}`);
    const body = accountBody(id);
    body.balances[0] = { asset_type: 'native', balance, selling_liabilities: '0' };
    return Response.json(body);
  });
  vi.stubGlobal('fetch', fetch);
  vi.stubGlobal('document', {
    createElement: (tag: string) => new TestElement(tag),
    createElementNS: (_namespace: string, tag: string) => new TestElement(tag),
    documentElement: { lang: '' },
    addEventListener: () => {},
  });
  vi.stubGlobal('window', {
    localStorage: { getItem: (key: string) => key === 'farfield/v1' ? JSON.stringify({ recipient: source, mnemonic: phrase, backedUp: true }) : null },
    addEventListener: () => {}, ...pageTimers,
  });
  const config = readOnlineConfig({ horizonUrl: TESTNET.horizonUrl, usdcIssuer: USDC.issuer, anchorHomeDomain: 'anchor.example' });
  startOnline(root as unknown as HTMLElement, config, port);
  const find = (tag: string, text?: string) => root.find((node) => node.tag === tag && (text === undefined || node.text === text))!;
  const click = (label: string) => find('button', label).dispatchEvent(new Event('click'));
  const submit = () => find('form').dispatchEvent(new Event('submit', { cancelable: true }));
  const input = (label: string) => find('label', label).find((node) => node.tag === 'input')!;
  const changeDestination = (address: string) => {
    const field = input(copy.destination);
    field.value = address;
    field.dispatchEvent(new Event('input'));
  };
  const reviewMove = async () => {
    click(copy.move);
    changeDestination(destination);
    input('Amount (USDC)').value = '2.125';
    submit();
    await vi.waitFor(() => expect(find('h1', copy.moveConfirm)).toBeDefined());
  };
  await vi.waitFor(() => expect(find('button', copy.move)).toBeDefined());
  return { root, fetch, find, click, submit, input, changeDestination, reviewMove, submitted, nativeBalances };
}

describe('online Move fee share', () => {
  const feeShareLine = 'Includes 0.01 XLM so the other wallet can pay its own fees. It does not come out of your USDC.';

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it.each([
    ['1.6', '1.5049999', true], ['1.6', '1.505', false],
    ['1.53002', '1.5', true], ['1.5300199', '1.5', false], ['1.51002', '1.5', false],
  ] as const)('moves USDC with source %s XLM and destination %s XLM (share: %s)', async (sourceXlm, targetXlm, shareFees) => {
    const page = await openOnline(sourceXlm, targetXlm);
    await page.reviewMove();
    expect(page.root.find((node) => node.tag === 'input' && node.type === 'checkbox')).toBeUndefined();
    expect(Boolean(page.find('p', feeShareLine))).toBe(shareFees);
    expect(page.root.text).toContain(shareFees ? 'Network fee: 0.00002 XLM' : 'Network fee: 0.00001 XLM');

    page.click(copy.moveSend);
    await vi.waitFor(() => expect(page.find('h1', copy.moveSuccess)).toBeDefined());
    expect(Boolean(page.find('p', feeShareLine))).toBe(shareFees);
    const parsed = TransactionBuilder.fromXDR(page.submitted[0]!, TESTNET.networkPassphrase);
    expect(parsed).toMatchObject({ fee: shareFees ? '200' : '100', signatures: [expect.anything()] });
    expect(parsed.operations[0]).toMatchObject({ type: 'payment', destination, amount: '2.1250000', asset });
    expect(parsed.operations).toHaveLength(shareFees ? 2 : 1);
    if (shareFees) {
      const share = parsed.operations[1];
      expect(share).toMatchObject({ type: 'payment', destination, amount: '0.0100000' });
      expect(share?.type === 'payment' && share.asset.isNative()).toBe(true);
    }
  });

  it('offers no fee-share control on the entry form and funds the same wallet only once', async () => {
    const page = await openOnline();
    page.click(copy.move);
    expect(page.root.find((node) => node.tag === 'input' && node.type === 'checkbox')).toBeUndefined();
    expect(page.root.text).not.toContain(feeShareLine);
    page.changeDestination(destination);
    page.input('Amount (USDC)').value = '2.125';
    page.submit();
    await vi.waitFor(() => expect(page.find('p', feeShareLine)).toBeDefined());
    page.click(copy.moveSend);
    await vi.waitFor(() => expect(page.find('h1', copy.moveSuccess)).toBeDefined());

    page.nativeBalances.set(destination, '1.51');
    page.click(copy.backToAccount);
    await vi.waitFor(() => expect(page.find('button', copy.move)).toBeDefined());
    await page.reviewMove();
    expect(page.find('p', feeShareLine)).toBeUndefined();
    page.click(copy.moveSend);
    await vi.waitFor(() => expect(page.find('h1', copy.moveSuccess)).toBeDefined());
    expect(page.find('p', feeShareLine)).toBeUndefined();
    const operations = page.submitted.map((envelope) => TransactionBuilder.fromXDR(envelope, TESTNET.networkPassphrase).operations.length);
    expect(operations).toEqual([2, 1]);
  });

  it.each(['source', 'destination'] as const)('drops the share and still moves USDC if the %s balance changes before signing', async (accountChanged) => {
    const page = await openOnline();
    await page.reviewMove();
    expect(page.find('p', feeShareLine)).toBeDefined();
    if (accountChanged === 'source') page.nativeBalances.set(source, '1.5300199');
    else page.nativeBalances.set(destination, '1.505');
    page.click(copy.moveSend);
    await vi.waitFor(() => expect(page.find('h1', copy.moveSuccess)).toBeDefined());
    expect(page.find('p', feeShareLine)).toBeUndefined();
    const parsed = TransactionBuilder.fromXDR(page.submitted[0]!, TESTNET.networkPassphrase);
    expect(parsed).toMatchObject({ fee: '100', operations: [{ type: 'payment', destination, amount: '2.1250000', asset }] });
  });

  it('shows an updated confirmation before adding a share when the destination balance falls', async () => {
    const page = await openOnline('1.6', '1.505');
    await page.reviewMove();
    expect(page.find('p', feeShareLine)).toBeUndefined();
    page.nativeBalances.set(destination, '1.5049999');
    page.click(copy.moveSend);
    await vi.waitFor(() => expect(page.find('h1', copy.moveConfirm)).toBeDefined());
    expect(page.find('p', feeShareLine)).toBeDefined();
    expect(page.submitted).toHaveLength(0);
    page.click(copy.moveSend);
    await vi.waitFor(() => expect(page.find('h1', copy.moveSuccess)).toBeDefined());
    expect(page.find('p', feeShareLine)).toBeDefined();
  });

  it('previews the destination and text memo on the final Move screen', async () => {
    const page = await openOnline();
    page.click(copy.move);
    page.changeDestination(destination);
    page.input('Amount (USDC)').value = '2';
    page.input(copy.memo).value = 'aid-123';
    page.submit();
    await vi.waitFor(() => expect(page.find('h1', copy.moveConfirm)).toBeDefined());
    expect(page.find('details').text).toContain(destination);
    expect(page.root.text).toContain('Memo (text): aid-123');
    expect(page.find('p', '2 USDC')).toBeDefined();
    expect(page.root.text).not.toContain('2.0000000');
    expect(page.submitted).toHaveLength(0);
  });

  it('keeps the full payment destination open across languages', async () => {
    const page = await openOnline();
    await page.reviewMove();
    page.find('details').open = true;
    selectLanguage(page.root, 'ar');
    expect(page.find('details').open).toBe(true);
    expect(page.find('details').text).toContain(destination);
  });

  it('isolates amounts and addresses on an RTL transfer screen', async () => {
    const page = await openOnline();
    page.click(copy.move);
    selectLanguage(page.root, 'ar');
    expect(page.input(strings.ar.destination).dir).toBe('ltr');
    const amount = page.input(fill(strings.ar.transferAmount, { asset: 'USDC' }));
    expect(amount.dir).toBe('ltr');
    expect(page.find('bdi', '0–9').dir).toBe('ltr');
    expect(page.find('bdi', '1.5').dir).toBe('ltr');
    amount.value = '1.25';
    page.input(strings.ar.destination).value = destination;
    page.submit();
    await vi.waitFor(() => expect(page.find('h1', strings.ar.moveConfirm)).toBeDefined());
    expect(page.find('p', destination).dir).toBe('ltr');
    expect(page.find('p', '1.25 USDC').dir).toBe('ltr');
    expect(page.find('bdi', '0.00002 XLM').dir).toBe('ltr');
    expect(page.find('bdi', '0.01 XLM').dir).toBe('ltr');
  });

  it('translates a Move error and retains the unsubmitted fields and confirmation', async () => {
    const page = await openOnline();
    page.click(copy.move);
    page.changeDestination('invalid');
    page.input('Amount (USDC)').value = '2.125';
    page.submit();
    expect(page.root.text).toContain(copy.moveBadAddress);

    page.changeDestination(destination);
    selectLanguage(page.root, 'fr');
    expect(page.find('h1')?.textContent).toBe(strings.fr.moveTitle);
    expect(page.root.text).toContain(strings.fr.moveBadAddress);
    expect(page.root.text).toContain(strings.fr.amountDecimal);
    expect(page.input(strings.fr.destination).value).toBe(destination);
    expect(page.input(fill(strings.fr.transferAmount, { asset: 'USDC' })).value).toBe('2.125');
    page.submit();
    await vi.waitFor(() => expect(page.find('h1', strings.fr.moveConfirm)).toBeDefined());
    selectLanguage(page.root, 'ht');
    expect(page.find('h1')?.textContent).toBe(strings.ht.moveConfirm);
    expect(page.root.text).toContain('2.125 USDC');
    expect(page.submitted).toHaveLength(0);
  });

  it.each(['cancel', 'timeout'] as const)('closes a tracked withdrawal on %s', async (action) => {
    vi.useFakeTimers();
    const close = vi.fn();
    const port: CashOutPort = {
      start: async () => ({ id: 'withdrawal', interactiveUrl: 'https://anchor.example/withdrawal' }),
      status: async () => ({ status: 'incomplete' }),
      close,
    };
    const page = await openOnline('1.6', '1.5', port);
    page.click(copy.cashOut);
    page.input('Amount (USDC)').value = '2';
    page.submit();
    await vi.advanceTimersByTimeAsync(0);
    if (action === 'cancel') page.click(copy.cancel);
    else await vi.advanceTimersByTimeAsync(CASH_OUT_TIMEOUT);
    expect(close).toHaveBeenCalledExactlyOnceWith('withdrawal');
  });

  it('keeps Cash out at one USDC payment with the original fee and anchor memo', async () => {
    vi.useFakeTimers();
    const port: CashOutPort = {
      start: vi.fn(async () => ({ id: 'withdrawal', interactiveUrl: 'https://anchor.example/withdrawal' })),
      status: vi.fn<CashOutPort['status']>(async () => ({
        status: 'pending_user_transfer_start', payment: { destination, amount: '2', memo: '123', memoType: 'id' },
      })),
    };
    const page = await openOnline('1.6', '1.5', port);
    page.click(copy.cashOut);
    page.input('Amount (USDC)').value = '2';
    page.submit();
    await vi.advanceTimersByTimeAsync(5_000);
    expect(page.root.text).toContain(destination);
    expect(page.root.text).toContain('Memo (id): 123');
    expect(page.root.text).toContain('Network fee: 0.00001 XLM');
    expect(page.root.text).not.toContain(feeShareLine);
    page.click(copy.moveSend);
    await vi.waitFor(() => expect(page.submitted).toHaveLength(1));
    const parsed = TransactionBuilder.fromXDR(page.submitted[0]!, TESTNET.networkPassphrase);
    expect(parsed).toMatchObject({ fee: '100', memo: { type: 'id', value: '123' }, operations: [
      { type: 'payment', destination, amount: '2.0000000', asset },
    ] });
  });

  it.each([
    ['iso4217:EUR', '1.8 EUR'], ['stellar:USDC:' + USDC.issuer, '1.8 USDC'], [undefined, '1.8'], ['iso4217:BAD UNIT', '1.8'],
  ] as const)('keeps the cash-out session and displays the reported output asset %s', async (amountOutAsset, expected) => {
    vi.useFakeTimers();
    const port: CashOutPort = {
      start: vi.fn(async () => ({ id: 'withdrawal', interactiveUrl: 'https://anchor.example/withdrawal' })),
      status: vi.fn<CashOutPort['status']>()
        .mockResolvedValueOnce({ status: 'pending_user_transfer_start', payment: { destination, amount: '2' } })
        .mockResolvedValueOnce({ status: 'completed', amountOut: '1.8000000', amountOutAsset }),
    };
    const page = await openOnline('1.6', '1.5', port);
    page.click(copy.cashOut);
    const amount = page.input('Amount (USDC)');
    amount.value = '2';
    amount.dispatchEvent(new Event('input'));
    selectLanguage(page.root, 'fr');
    expect(page.input(fill(strings.fr.transferAmount, { asset: 'USDC' })).value).toBe('2');
    page.submit();
    await vi.advanceTimersByTimeAsync(5_000);
    page.click(strings.fr.moveSend);
    selectLanguage(page.root, 'ht');
    await vi.advanceTimersByTimeAsync(5_000);
    expect(port.start).toHaveBeenCalledTimes(1);
    expect(page.submitted).toHaveLength(1);
    expect(page.find('h1')?.textContent).toBe(strings.ht.cashCompleted);
    expect(page.root.text).toContain(expected);
    selectLanguage(page.root, 'en');
    expect(page.find('p', 'Amount withdrawn: ' + expected)).toBeDefined();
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
    expect(pageMode(true, { backedUp: false })).toBe('backup');
  });

  it('uses testnet defaults only with absent configuration and validates optional URLs', () => {
    expect(readOnlineConfig(null)).toMatchObject({ horizonUrl: TESTNET.horizonUrl, usdcAssetCode: 'USDC', usdcIssuer: USDC.issuer, explorerTxUrl: TESTNET.explorerTxBase });
    expect(readOnlineConfig({ served: 'hosted' })).toMatchObject({ usdcAssetCode: 'USDC', horizonUrl: undefined, usdcIssuer: undefined });
    expect(readOnlineConfig({ horizonUrl: 'http://192.168.1.2', explorerTxUrl: 'javascript:alert(1)' })).toMatchObject({ horizonUrl: undefined, explorerTxUrl: undefined });
  });
});

it('rejects other Stellar network and USDC configuration on the online face', () => {
  expect(() => readOnlineConfig({ networkPassphrase: 'mainnet' })).toThrow(/testnet/i);
  expect(() => readOnlineConfig({ usdcSac: 'invalid' })).toThrow(/testnet/i);
});

it('refuses a returned amount different from the requested Cash out amount', () => {
  const launch = nextCashOut(initialCashOut, { type: 'start', amount: '1', now: 0, minimum: 1n, maximum: 100_000_000n });
  const waiting = nextCashOut(launch, { type: 'started', now: 0, result: { id: 'x', interactiveUrl: 'https://anchor.example/' } });
  const polling = nextCashOut(waiting, { type: 'tick', now: 5000 });
  expect(nextCashOut(polling, {
    type: 'status', now: 5000, result: { status: 'pending_user_transfer_start', payment: { destination, amount: '11' } },
  })).toMatchObject({ step: 'failed', error: 'anchor' });
});

describe('recipient startup and recovery', () => {
  afterEach(() => vi.unstubAllGlobals());

  async function page(saved: string | null, referenceLedger = 1_000_000, secure = true, languages: string[] = [], serviceWorker?: object,
    memory = new Map<string, string>(), connection: 'online' | 'offline' | 'stalled' | 'failed' | 'history-error' = 'online',
    served: 'hosted' | 'kiosk' = 'hosted', search = '', framed = false) {
    const root = new TestElement('main');
    const body = new TestElement('body');
    body.append(root);
    if (saved !== null) memory.set('farfield/v1', saved);
    const classes = new Set<string>();
    // Hidden from comparisons: only the practice phone puts a class on the page.
    const html = Object.defineProperty({ lang: '', dir: '' }, 'classList', { value: classes }) as { lang: string; dir: string; classList: Set<string> };
    vi.stubGlobal('navigator', { languages, onLine: connection !== 'offline', ...(serviceWorker && { serviceWorker }) });
    const doc = Object.assign(new EventTarget(), {
      createElement: (tag: string) => new TestElement(tag), getElementById: () => null,
      createElementNS: (_namespace: string, tag: string) => new TestElement(tag),
      documentElement: html, hidden: false,
    });
    vi.stubGlobal('document', doc);
    const open = new Set<string>();
    const own = {
      isSecureContext: secure, addEventListener() {}, ...pageTimers, location: { search },
      localStorage: {
        getItem: (key: string) => memory.get(key) ?? null,
        setItem: (key: string, value: string) => memory.set(key, value),
        removeItem: (key: string) => memory.delete(key),
      },
    };
    vi.stubGlobal('window', Object.assign(own, { parent: framed ? {} : own }));
    const fetch = vi.fn<typeof globalThis.fetch>(async (input) => {
      if (connection === 'stalled') return new Promise<Response>(() => {});
      if (connection === 'offline' || connection === 'failed') throw new Error('unreachable');
      const path = new URL(String(input)).pathname;
      if (connection === 'history-error' && path.startsWith('/accounts/')) {
        if (path.endsWith('/payments')) throw new Error('history unavailable');
        return Response.json(accountBody());
      }
      if (path.startsWith('/accounts/')) {
        const [id, history] = path.slice('/accounts/'.length).split('/');
        if (!open.has(id!)) return new Response(null, { status: 404 });
        return Response.json(history ? { _embedded: { records: [] } } : accountBody(id));
      }
      return Response.json({ history_latest_ledger: referenceLedger, history_latest_ledger_closed_at: new Date().toISOString() });
    });
    vi.stubGlobal('fetch', fetch);
    const { startRecipientPage } = await import('../src/recipient/main');
    startRecipientPage(root as unknown as HTMLElement, JSON.stringify({
      programName: 'Farfield', networkPassphrase: TESTNET.networkPassphrase, usdcSac: USDC.sac, usdcIssuer: USDC.issuer,
      ...(secure ? { served } : { referenceLedger, referenceUnixSeconds: Math.floor(Date.now() / 1000) }),
      horizonUrl: TESTNET.horizonUrl,
    }));
    const click = (label: string) => root.find((node) => node.tag === 'button' && node.textContent === label)!.dispatchEvent(new Event('click'));
    const show = (hidden: boolean) => { doc.hidden = hidden; doc.dispatchEvent(new Event('visibilitychange')); };
    return { body, root, memory, fetch, click, html, open, show };
  }

  const worker = () => ({ register: vi.fn(async () => ({})), ready: Promise.resolve() });
  const ledgerKey = 'farfield/testnet/ledger';

  it.each([true, false])('keeps only the expanded registration details open (secure: %s)', async (secure) => {
    const p = await page(JSON.stringify({ recipient: source, mnemonic: phrase, backedUp: true }), undefined, secure);
    await vi.waitFor(() => expect(p.root.text).toContain('FF1.'));
    const details = () => p.root.querySelectorAll('details');
    details()[0]!.open = true;
    selectLanguage(p.root, 'tr');
    expect(details()[0]!.open).toBe(true);
    expect(details()[0]!.text).toContain(strings.tr.whatISigned);
    if (secure) {
      expect(details()[1]!.open).toBe(false);
      details()[1]!.open = true;
      selectLanguage(p.root, 'fr');
      expect(details().map((d) => d.open)).toEqual([true, true]);
    }
  });

  it('reopens the hosted page in airplane mode and signs the registration QR after backup', async () => {
    const first = await page(null, 12345, true, [], worker());
    await vi.waitFor(() => expect(first.body.text).toContain(copy.readyOffline));
    expect(first.memory.has(ledgerKey)).toBe(true);
    const ref = JSON.parse(first.memory.get(ledgerKey)!);
    expect(ref).toEqual({ ledger: 12345, unixSeconds: expect.any(Number) });
    const now = Math.floor(Date.now() / 1000);
    ref.unixSeconds = now - 600;
    first.memory.set(ledgerKey, JSON.stringify(ref));
    const p = await page(null, undefined, true, [], worker(), first.memory, 'offline');
    p.click(copy.createKey);
    const check = p.root.find((node) => node.type === 'checkbox')!;
    check.checked = true;
    check.dispatchEvent(new Event('change'));
    p.click(copy.continue);
    await vi.waitFor(() => expect(p.root.text).toContain('FF1.'));
    const saved = JSON.parse(p.memory.get('farfield/v1')!);
    const signed = decodeRegistrationToken(saved.token, TESTNET.networkPassphrase);
    expect(signed.recipient).toBe(saved.recipient);
    const expiry = (nowUnixSeconds: number) => validUntilLedger({
      referenceLedger: ref.ledger, referenceUnixSeconds: ref.unixSeconds, nowUnixSeconds,
    });
    expect(signed.validUntilLedger).toBeGreaterThanOrEqual(expiry(now));
    expect(signed.validUntilLedger).toBeLessThanOrEqual(expiry(Math.floor(Date.now() / 1000)));
    const qr = createRegistrationQr(saved.token);
    expect(p.root.find((n) => n.tag === 'img')?.src).toBe(qr.createDataURL(5, QR_MARGIN_MODULES * 5));
    const scan = readQrFrame(qrToRgba(qr));
    expect(scan).toBe(saved.token);
    expect(checkToken(scan!, {
      networkPassphrase: TESTNET.networkPassphrase, usdcSac: USDC.sac, currentLedger: ref.ledger + 120,
    })).toMatchObject({ decoded: { recipient: saved.recipient } });
    expect(p.root.text).toContain(addressCode(saved.recipient));
    expect(p.fetch).not.toHaveBeenCalled();
    await page(null, 23456, true, [], undefined, p.memory);
    await vi.waitFor(() => expect(JSON.parse(p.memory.get(ledgerKey)!).ledger).toBe(23456));
  });

  it('shows a saved registration immediately even if Horizon never answers', async () => {
    const entry = await signTrustAuthorization({
      recipient: keypairFromMnemonic(phrase), usdcSac: USDC.sac,
      nonce: 1n, validUntilLedger: 9_000_000, networkPassphrase: TESTNET.networkPassphrase,
    });
    const token = encodeRegistrationToken(entry, TESTNET.networkPassphrase);
    const saved = JSON.stringify({ recipient: source, mnemonic: phrase, backedUp: true, token });
    const p = await page(saved, undefined, true, [], undefined, undefined, 'stalled');
    expect(p.root.text).toContain(token);
    expect(p.root.find((n) => n.tag === 'img')).toBeDefined();
    expect(p.memory.get('farfield/v1')).toBe(saved);
  });

  it('does not issue a new registration when an open account loses its payment history connection', async () => {
    const saved = JSON.stringify({ recipient: source, mnemonic: phrase, backedUp: true });
    const p = await page(saved, undefined, true, [], worker(), undefined, 'history-error');
    await vi.waitFor(() => expect(p.root.text).toContain(copy.networkError));
    expect(p.root.text).not.toContain('FF1.');
    expect(p.memory.get('farfield/v1')).toBe(saved);
  });

  it.each(['hosted', 'kiosk'] as const)('checks expiry against a fresh ledger on the secure %s page', async (served) => {
    const entry = await signTrustAuthorization({
      recipient: keypairFromMnemonic(phrase), usdcSac: USDC.sac,
      nonce: 1n, validUntilLedger: 1_000_000, networkPassphrase: TESTNET.networkPassphrase,
    });
    const token = encodeRegistrationToken(entry, TESTNET.networkPassphrase);
    const saved = JSON.stringify({ recipient: source, mnemonic: phrase, backedUp: true, token });
    const p = await page(saved, 1_000_001, true, [], undefined, undefined, 'online', served);
    await vi.waitFor(() => expect(JSON.parse(p.memory.get('farfield/v1')!).token).not.toBe(token));
    expect(p.memory.has(ledgerKey)).toBe(served === 'hosted');
  });

  it('does not reuse an expired token when the reference is too old to sign a replacement', async () => {
    const entry = await signTrustAuthorization({
      recipient: keypairFromMnemonic(phrase), usdcSac: USDC.sac,
      nonce: 1n, validUntilLedger: 1_000_001, networkPassphrase: TESTNET.networkPassphrase,
    });
    const token = encodeRegistrationToken(entry, TESTNET.networkPassphrase);
    const saved = JSON.stringify({ recipient: source, mnemonic: phrase, backedUp: true, token });
    const memory = new Map([[ledgerKey, JSON.stringify({ ledger: 1_000_000, unixSeconds: 1 })]]);
    const p = await page(saved, undefined, true, [], worker(), memory, 'offline');
    await vi.waitFor(() => expect(p.root.text).toContain(copy.registrationInternet));
    expect(p.body.text).not.toContain(token);
    expect(p.body.text).not.toContain(copy.readyOffline);
  });

  it('uses the saved reference on a network error and replaces an expired token', async () => {
    const entry = await signTrustAuthorization({
      recipient: keypairFromMnemonic(phrase), usdcSac: USDC.sac,
      nonce: 1n, validUntilLedger: 1_000_001, networkPassphrase: TESTNET.networkPassphrase,
    });
    const token = encodeRegistrationToken(entry, TESTNET.networkPassphrase);
    const memory = new Map([[ledgerKey, JSON.stringify({ ledger: 1_000_000, unixSeconds: Math.floor(Date.now() / 1000) - 60 })]]);
    const saved = JSON.stringify({ recipient: source, mnemonic: phrase, backedUp: true, token });
    const p = await page(saved, undefined, true, [], worker(), memory, 'failed');
    await vi.waitFor(() => expect(p.root.text).toContain('FF1.'));
    expect(p.root.text).not.toContain(token);
    expect(p.root.text).not.toContain(copy.accountNotOpen);
  });

  it.each([undefined, '{bad', '{"ledger":0,"unixSeconds":1}'])('explains the first online step without a usable reference (%s)', async (bad) => {
    const memory = new Map<string, string>();
    if (bad) memory.set(ledgerKey, bad);
    const saved = JSON.stringify({ recipient: source, mnemonic: phrase, backedUp: true });
    const p = await page(saved, undefined, true, [], worker(), memory, 'failed');
    await vi.waitFor(() => expect(p.body.text).toMatch(/connect to the internet once.*registration QR/i));
    expect(p.body.text).not.toContain(copy.readyOffline);
    expect(p.root.text).not.toContain('FF1.');
  });

  it('translates the offline readiness message when the language changes', async () => {
    const p = await page(null, undefined, true, [], worker());
    await vi.waitFor(() => expect(p.body.text).toContain(copy.readyOffline));
    selectLanguage(p.root, 'tr');
    expect(p.body.text).toContain(strings.tr.readyOffline);
    expect(p.body.text).not.toContain(copy.readyOffline);
  });

  it('retries a failed initial ledger read when the worker activates before announcing readiness', async () => {
    let activate!: () => void;
    const ready = new Promise<void>((resolve) => { activate = resolve; });
    const p = await page(null, undefined, true, [], { ...worker(), ready }, undefined, 'failed');
    expect(p.memory.has(ledgerKey)).toBe(false);
    expect(p.body.text).not.toContain(copy.readyOffline);
    p.fetch.mockResolvedValueOnce(Response.json({
      history_latest_ledger: 98765, history_latest_ledger_closed_at: new Date().toISOString(),
    }));
    activate();
    await vi.waitFor(() => expect(p.body.text).toContain(copy.readyOffline));
    expect(JSON.parse(p.memory.get(ledgerKey)!).ledger).toBe(98765);
  });

  it.each([true, false])('shows one language list on the welcome screen and saves the selected language (secure: %s)', async (secure) => {
    const p = await page(null, undefined, secure, ['ht-HT', 'fr']);
    const names = ['English', 'Français', 'Kreyòl ayisyen', 'Español', 'Português', 'Українська', 'Русский', 'العربية', 'دری', 'پښتو', 'Türkçe', 'Kiswahili', 'Soomaali', 'አማርኛ', 'Hausa', 'বাংলা', 'မြန်မာ', 'Filipino'];
    expect(p.html.lang).toBe('ht');
    const list = p.root.find((node) => node.tag === 'section')?.find((node) => node.tag === 'select');
    expect(list?.elements().filter((node) => node.tag === 'option').map((node) => node.textContent)).toEqual(names);
    // One language list per screen: on the welcome screen it is in the main section, not the footer.
    expect(p.root.find((node) => node.tag === 'footer')?.find((node) => node.tag === 'select')).toBeUndefined();
    expect(p.root.text).toContain(strings.ht.createKey);
    selectLanguage(p.root, 'ps');
    expect(p.html).toEqual({ lang: 'ps', dir: 'rtl' });
    selectLanguage(p.root, 'fr');
    expect(p.html).toEqual({ lang: 'fr', dir: 'ltr' });
    expect(p.memory.get('farfield/lang')).toBe('fr');
    expect(p.root.text).toContain(strings.fr.createKey);
  });

  it.each([true, false])('keeps the backup step, key and checked confirmation (secure: %s)', async (secure) => {
    const saved = JSON.stringify({ recipient: source, mnemonic: phrase, backedUp: false });
    const p = await page(saved, undefined, secure);
    const checkbox = () => p.root.find((node) => node.tag === 'input' && node.type === 'checkbox')!;
    checkbox().checked = true;
    checkbox().dispatchEvent(new Event('change'));
    expect(p.root.text).toContain(strings.en.backupWarning);
    const words = () => p.root.elements().filter((node) => node.tag === 'li').map((node) => node.textContent);
    expect(words()).toEqual(phrase.split(' '));
    selectLanguage(p.root, 'prs');
    expect(p.root.text).toContain(strings.prs.backupWarning);
    expect(p.root.text).not.toContain(strings.en.backupWarning);
    expect(words()).toEqual(phrase.split(' '));
    selectLanguage(p.root, 'fr');
    expect(checkbox().checked).toBe(true);
    expect(p.root.text).toContain(strings.fr.backupTitle);
    expect(p.memory.get('farfield/v1')).toBe(saved);
    expect(p.fetch).toHaveBeenCalledTimes(secure ? 1 : 0);
    if (secure) expect(p.fetch.mock.calls[0]?.[0]).toBe(TESTNET.horizonUrl + '/');
  });

  it('keeps typed recovery words and the restore confirmation when switching languages', async () => {
    const p = await page(null);
    p.click(copy.restore);
    const words = () => p.root.find((node) => node.tag === 'textarea')!;
    words().value = phrase;
    words().dispatchEvent(new Event('input'));
    selectLanguage(p.root, 'ht');
    expect(words().value).toBe(phrase);
    p.root.find((node) => node.tag === 'form')!.dispatchEvent(new Event('submit', { cancelable: true }));
    selectLanguage(p.root, 'fr');
    expect(p.root.text).toContain(strings.fr.restoreConfirm);
    expect(p.root.text).toContain(source);
    expect(p.memory.has('farfield/v1')).toBe(false);
  });

  it('does not register a service worker in an insecure context', async () => {
    const register = vi.fn();
    const p = await page(null, 1_000_000, false, [], { register });
    expect(register).not.toHaveBeenCalled();
    expect(p.body.text).not.toContain('Ready offline on this phone');
  });

  it('shows readiness in a footer only after activation and keeps it through page renders', async () => {
    const register = vi.fn(async () => ({}));
    let activate!: () => void;
    const ready = new Promise<void>((resolve) => { activate = resolve; });
    const p = await page(null, 1_000_000, true, [], { register, ready });
    expect(register).toHaveBeenCalledExactlyOnceWith('sw.js');
    expect(p.body.text).not.toContain('Ready offline on this phone');
    activate();
    await ready;
    await vi.waitFor(() => expect(p.body.text).toContain(copy.readyOffline));
    expect(p.body.elements().filter((node) => node.tag === 'footer').map((node) => node.text).join(' ')).toContain('Ready offline on this phone');
    p.click(copy.restore);
    expect(p.body.elements().filter((node) => node.tag === 'footer').map((node) => node.text).join(' ')).toContain('Ready offline on this phone');
  });

  it('continues backup after a reload without querying the account', async () => {
    const p = await page(JSON.stringify({ recipient: source, mnemonic: phrase, backedUp: false }));
    expect(p.root.text).toContain(copy.backupTitle);
    expect(p.fetch.mock.calls.map(([url]) => url)).toEqual([TESTNET.horizonUrl + '/']);
  });

  it('previews the address and code before writing a replacement', async () => {
    const otherPhrase = 'legal winner thank year wave sausage worth useful legal winner thank yellow';
    const saved = JSON.stringify({ recipient: keypairFromMnemonic(otherPhrase).publicKey(), mnemonic: otherPhrase, backedUp: true });
    const p = await page(saved);
    p.click(copy.restore);
    p.root.find((node) => node.tag === 'textarea')!.value = phrase;
    p.root.find((node) => node.tag === 'form')!.dispatchEvent(new Event('submit', { cancelable: true }));
    p.click(copy.replaceReview);
    expect(p.root.text).toContain(source);
    expect(p.root.text).toContain(addressCode(source));
    expect(p.memory.get('farfield/v1')).toBe(saved);
    p.click(copy.replaceConfirm);
    expect(JSON.parse(p.memory.get('farfield/v1')!).recipient).toBe(source);
  });

  it.each([true, false])('refreshes and displays expired registration (secure context: %s)', async (secure) => {
    const ledger = 1_000_000;
    const entry = await signTrustAuthorization({
      recipient: keypairFromMnemonic(phrase), usdcSac: USDC.sac,
      nonce: 1n, validUntilLedger: ledger, networkPassphrase: TESTNET.networkPassphrase,
    });
    const token = encodeRegistrationToken(entry, TESTNET.networkPassphrase);
    const p = await page(JSON.stringify({ recipient: source, mnemonic: phrase, backedUp: true, token, registeredAt: '2026-01-01' }), ledger, secure);
    await vi.waitFor(() => {
      const fresh = JSON.parse(p.memory.get('farfield/v1')!).token;
      expect(fresh).toBeTruthy();
      expect(fresh).not.toBe(token);
      expect(p.root.text).toContain(fresh);
      expect(decodeRegistrationToken(fresh, TESTNET.networkPassphrase).validUntilLedger).toBeGreaterThan(ledger);
    });
  });

  it.each([true, false])('blocks key creation over a corrupt record (secure context: %s)', async (secure) => {
    const p = await page('{bad JSON', undefined, secure);
    expect(p.root.text).toMatch(/saved key.*corrupt/i);
    expect(p.root.find((n) => n.tag === 'button' && n.textContent === copy.createKey)).toBeUndefined();
    expect(p.memory.get('farfield/v1')).toBe('{bad JSON');
    expect(p.memory.get('farfield/v1/corrupt')).toBe('{bad JSON');
  });

  const backedUp = JSON.stringify({ recipient: source, mnemonic: phrase, backedUp: true });
  const accountReads = (p: { fetch: { mock: { calls: unknown[][] } } }, recipient = source) =>
    p.fetch.mock.calls.filter(([url]) => String(url).endsWith(`/accounts/${recipient}`)).length;

  describe('balance without a click', () => {
    afterEach(() => vi.useRealTimers());

    it('shows the first payment within seconds of its arrival and then keeps reading', async () => {
      vi.useFakeTimers();
      const p = await page(backedUp);
      await vi.waitFor(() => expect(p.root.text).toContain('FF1.'));
      expect(p.root.text).toContain(copy.accountNotOpen);
      p.open.add(source);
      await vi.advanceTimersByTimeAsync(5_000);
      expect(p.root.text).toContain('5.1234567 USDC');
      expect(p.root.text).not.toContain('FF1.');
      const reads = accountReads(p);
      const heading = p.root.find((node) => node.tag === 'h1');
      await vi.advanceTimersByTimeAsync(10_000);
      expect(accountReads(p)).toBe(reads + 2);
      expect(p.root.find((node) => node.tag === 'h1'), 'no redraw without news').toBe(heading);
      expect(p.root.find((node) => node.tag === 'button' && node.textContent === copy.refresh)).toBeDefined();
    });

    it('stops while the page is hidden and reads at once when it is shown again', async () => {
      vi.useFakeTimers();
      const p = await page(backedUp);
      await vi.waitFor(() => expect(p.root.text).toContain('FF1.'));
      p.show(true);
      p.open.add(source);
      const reads = accountReads(p);
      await vi.advanceTimersByTimeAsync(60_000);
      expect(accountReads(p)).toBe(reads);
      p.show(false);
      await vi.advanceTimersByTimeAsync(0);
      expect(p.root.text).toContain('5.1234567 USDC');
    });

    it('waits longer after each network error and slows down when nothing changes', async () => {
      vi.useFakeTimers();
      const p = await page(backedUp);
      await vi.waitFor(() => expect(p.root.text).toContain('FF1.'));
      p.fetch.mockRejectedValue(new Error('unreachable'));
      const reads = accountReads(p);
      const readsAfter = async (ms: number) => { await vi.advanceTimersByTimeAsync(ms); return accountReads(p) - reads; };
      expect(await readsAfter(5_000)).toBe(1);
      expect(await readsAfter(9_000)).toBe(1);
      expect(await readsAfter(1_000)).toBe(2);
      expect(await readsAfter(19_000)).toBe(2);
      expect(await readsAfter(1_000)).toBe(3);
      expect(p.root.text, 'the registration stays on screen').toContain('FF1.');
      expect(p.root.text).not.toContain(copy.networkError);

      const quiet = await page(backedUp);
      await vi.advanceTimersByTimeAsync(6 * 60_000);
      const before = accountReads(quiet);
      await vi.advanceTimersByTimeAsync(60_000);
      expect(accountReads(quiet) - before).toBe(2);
    });

    it('does not read or redraw while a payment form is open', async () => {
      vi.useFakeTimers();
      const page = await openOnline();
      page.click(copy.move);
      page.changeDestination(destination);
      const field = page.input(copy.destination);
      const calls = page.fetch.mock.calls.length;
      await vi.advanceTimersByTimeAsync(60_000);
      expect(page.input(copy.destination)).toBe(field);
      expect(field.value).toBe(destination);
      expect(page.fetch.mock.calls).toHaveLength(calls);
    });
  });

  describe('a second person for the two-tab demo', () => {
    const first = 'farfield/v1';
    const second = 'farfield/v1/second-person';
    /** Tabs of one browser: every channel hears what the others say. */
    class Channel {
      static open = new Set<Channel>();
      onmessage?: (event: { data: unknown }) => void;
      constructor() { Channel.open.add(this); }
      postMessage(data: unknown) {
        for (const other of Channel.open) if (other !== this) queueMicrotask(() => other.onmessage?.({ data }));
      }
      close() { Channel.open.delete(this); }
    }
    beforeEach(() => {
      vi.useFakeTimers();
      Channel.open.clear();
      vi.stubGlobal('BroadcastChannel', Channel);
    });
    afterEach(() => vi.useRealTimers());

    function openPanel() {
      const panel = openHandoff((m) => {
        if (m.type === 'ping') panel.post({ type: 'pong', id: m.id });
        if (m.type === 'registration') panel.post({ type: 'received', id: m.id, addressCode: '1234' });
      });
      return panel;
    }
    type Opened = Awaited<ReturnType<typeof page>>;
    const has = (p: Opened, label: string) => p.root.find((node) => node.tag === 'button' && node.textContent === label) !== undefined;
    const reopen = (p: Opened) => page(null, undefined, true, [], undefined, p.memory);
    async function delivered() {
      const p = await page(backedUp);
      await vi.waitFor(() => expect(p.root.text).toContain('FF1.'));
      p.click(copy.sendToPanel);
      await vi.advanceTimersByTimeAsync(0);
      return p;
    }
    function create(p: Opened) {
      p.click(copy.createKey);
      const check = p.root.find((node) => node.type === 'checkbox')!;
      check.checked = true;
      check.dispatchEvent(new Event('change'));
      p.click(copy.continue);
    }

    it('is offered only after delivery and only while a panel answers', async () => {
      const panel = openPanel();
      const p = await page(backedUp);
      await vi.waitFor(() => expect(p.root.text).toContain('FF1.'));
      await vi.advanceTimersByTimeAsync(10_000);
      expect(has(p, copy.registerAnother), 'before delivery').toBe(false);
      p.click(copy.sendToPanel);
      await vi.advanceTimersByTimeAsync(0);
      expect(has(p, copy.registerAnother)).toBe(true);
      panel.close();
      await vi.advanceTimersByTimeAsync(8_000);
      expect(has(p, copy.registerAnother), 'after the panel closed').toBe(false);
      const again = openPanel();
      await vi.advanceTimersByTimeAsync(5_000);
      expect(has(p, copy.registerAnother), 'after the panel opened again').toBe(true);
      await vi.advanceTimersByTimeAsync(6 * 60_000);
      again.close();
      await vi.advanceTimersByTimeAsync(8_000);
      expect(has(p, copy.registerAnother), 'on a page left alone for minutes').toBe(false);
    });

    it('is offered for an open account after a reload, but never on a phone or on the kiosk page', async () => {
      const open = async (served: 'hosted' | 'kiosk') => {
        const p = await page(backedUp, undefined, true, [], undefined, undefined, 'online', served);
        p.open.add(source);
        await vi.advanceTimersByTimeAsync(20_000);
        expect(p.root.text).toContain('5.1234567 USDC');
        return p;
      };
      expect(has(await open('hosted'), copy.registerAnother), 'no panel in this browser').toBe(false);
      const panel = openPanel();
      expect(has(await open('hosted'), copy.registerAnother)).toBe(true);
      expect(has(await open('kiosk'), copy.registerAnother), 'kiosk').toBe(false);
      panel.close();
    });

    it('keeps the first key untouched and both people across reloads', async () => {
      openPanel();
      const p = await delivered();
      const saved = p.memory.get(first);
      p.click(copy.registerAnother);
      expect(p.root.text).toContain(copy.onlineWelcome);
      expect(p.root.text).not.toContain(source);
      expect(has(p, copy.firstPerson)).toBe(true);
      create(p);
      expect(has(p, copy.firstPerson)).toBe(true);
      await vi.waitFor(() => expect(p.root.text).toContain('FF1.'));
      const other = JSON.parse(p.memory.get(second)!) as { recipient: string };
      expect(other.recipient).not.toBe(source);
      expect(p.root.text).toContain(other.recipient);
      expect(p.memory.get(first)).toBe(saved);
      p.click(copy.sendToPanel);
      await vi.advanceTimersByTimeAsync(10_000);
      expect(has(p, copy.registerAnother), 'two people are enough').toBe(false);

      const reloaded = await reopen(p);
      expect(reloaded.root.text).toContain(other.recipient);
      reloaded.click(copy.firstPerson);
      expect(reloaded.root.text).toContain(source);
      expect(reloaded.root.text).not.toContain(other.recipient);
      await vi.advanceTimersByTimeAsync(10_000);
      expect(has(reloaded, copy.registerAnother)).toBe(false);

      const again = await reopen(reloaded);
      expect(again.root.text).toContain(source);
      again.click(copy.secondPerson);
      expect(again.root.text).toContain(other.recipient);
      expect(JSON.parse(again.memory.get(first)!)).toMatchObject({ recipient: source, mnemonic: phrase, backedUp: true });
      expect(JSON.parse(again.memory.get(second)!).recipient).toBe(other.recipient);
    });

    it('opens on the first person when the button was pressed by mistake', async () => {
      openPanel();
      const p = await delivered();
      const saved = p.memory.get(first);
      p.click(copy.registerAnother);
      const reloaded = await reopen(p);
      expect(reloaded.root.text).toContain(source);
      expect(reloaded.memory.get(first)).toBe(saved);
      expect(reloaded.memory.has(second)).toBe(false);
    });

    it('restores a backup card over the second person only', async () => {
      openPanel();
      const p = await delivered();
      const saved = p.memory.get(first);
      p.click(copy.registerAnother);
      create(p);
      p.click(copy.restore);
      p.root.find((node) => node.tag === 'textarea')!.value = 'legal winner thank year wave sausage worth useful legal winner thank yellow';
      p.root.find((node) => node.tag === 'form')!.dispatchEvent(new Event('submit', { cancelable: true }));
      p.click(copy.replaceReview);
      p.click(copy.replaceConfirm);
      expect(JSON.parse(p.memory.get(second)!).mnemonic).toMatch(/^legal winner/);
      expect(p.memory.get(first)).toBe(saved);
    });
  });

  describe('the pointer', () => {
    const tick = (p: { root: TestElement }) => {
      const box = p.root.find((node) => node.type === 'checkbox')!;
      box.checked = true;
      box.dispatchEvent(new Event('change'));
    };

    it.each([true, false])('leads to a saved key, one press after the other, and lets the code speak for itself (secure: %s)', async (secure) => {
      const p = await page(null, undefined, secure);
      expect(pointing).toMatchObject({ at: copy.createKey, label: undefined });
      p.click(copy.createKey);
      expect(pointing.at).toBe(copy.backupSaved);
      tick(p);
      expect(pointing.at).toBe(copy.continue);
      p.click(copy.continue);
      await vi.waitFor(() => expect(p.root.text).toContain('FF1.'));
      expect(pointing.at).toBeUndefined();
    });

    it('says its words in English only', async () => {
      const p = await page(null);
      selectLanguage(p.root, 'uk');
      expect(pointing).toMatchObject({ at: strings.uk.createKey, label: '' });
    });
  });

  describe('the practice phone', () => {
    const slot = 'farfield/v1/practice';
    const open = (memory = new Map<string, string>(), container: object = worker(), framed = true) =>
      page(null, undefined, true, [], container, memory, 'online', 'hosted', '?practice', framed);

    it('keeps its one person apart from the people of this browser', async () => {
      const memory = new Map([['farfield/v1', backedUp]]);
      const p = await open(memory);
      expect(p.html.classList.has('practice')).toBe(true);
      expect(p.root.text).toContain(copy.onlineWelcome);
      expect(p.root.text, 'no key from elsewhere belongs in it').not.toContain(copy.restore);
      p.click(copy.createKey);
      const { recipient } = JSON.parse(memory.get(slot)!) as { recipient: string };
      expect(recipient).not.toBe(source);
      expect(memory.get('farfield/v1')).toBe(backedUp);
      expect(p.root.text).not.toContain(copy.secondPerson);
    });

    it('hands its registration to the panel with the one main button, and then rests', async () => {
      const received: HandoffMessage[] = [];
      const panel = openHandoff((m) => {
        received.push(m);
        if (m.type === 'registration') panel.post({ type: 'received', id: m.id, addressCode: addressCode(source) });
      });
      const p = await open(new Map([[slot, backedUp]]));
      await vi.waitFor(() => expect(pointing.at).toBe(copy.sendToPanel));
      const scrollTo = window.scrollTo = vi.fn();
      p.click(copy.sendToPanel);
      await vi.waitFor(() => expect(p.root.text).toContain(copy.panelReceived.split('{code}')[0]!));
      expect(p.root.text).not.toContain(copy.sendToPanel);
      // The officer asks for the code now, and it stands at the top of the screen.
      expect(scrollTo).toHaveBeenCalledWith(0, 0);
      expect(received.some((m) => m.type === 'registration')).toBe(true);
      expect(pointing.at).toBeUndefined();
      expect(p.root.querySelector('.primary:not(:disabled)'), 'nothing left to press').toBeNull();
      expect(p.root.text, 'one phone, one person').not.toContain(copy.registerAnother);
      panel.close();
    });

    it('is a practice phone only in the frame of the panel; its address opened by itself is the page itself', async () => {
      const container = worker();
      const memory = new Map([['farfield/v1', backedUp], [slot, 'somebody else']]);
      const p = await open(memory, container, false);
      expect(p.html.classList.has('practice')).toBe(false);
      await vi.waitFor(() => expect(p.root.text).toContain('FF1.'));
      expect(memory.get(slot)).toBe('somebody else');
      expect(container.register).toHaveBeenCalled();
    });

    it('does not install itself for offline use', async () => {
      const container = worker();
      await open(undefined, container);
      await Promise.resolve();
      expect(container.register).not.toHaveBeenCalled();
    });
  });

  describe('a browser that cannot keep the page', () => {
    const footer = (p: { body: TestElement }) => p.body.elements().filter((node) => node.tag === 'footer').map((node) => node.text).join(' ');

    it.each(['refused', 'missing', 'failed'] as const)('says so in the footer (%s)', async (how) => {
      const installing = Object.assign(new EventTarget(), { state: 'installing' });
      const container = how === 'missing' ? undefined : {
        register: vi.fn(async () => { if (how === 'refused') throw new Error('denied'); return { installing, active: null }; }),
        ready: new Promise<void>(() => {}),
      };
      const p = await page(null, undefined, true, [], container);
      if (how === 'failed') {
        await vi.waitFor(() => expect(container!.register).toHaveBeenCalled());
        await Promise.resolve();
        expect(footer(p)).not.toContain(copy.offlineFailed);
        installing.state = 'redundant';
        installing.dispatchEvent(new Event('statechange'));
      }
      await vi.waitFor(() => expect(footer(p)).toContain(copy.offlineFailed));
      expect(footer(p)).not.toContain(copy.readyOffline);
      selectLanguage(p.root, 'tr');
      expect(footer(p)).toContain(strings.tr.offlineFailed);
    });

    it('stays quiet when the page is saved, and on the kiosk page', async () => {
      const saved = await page(null, undefined, true, [], worker());
      await vi.waitFor(() => expect(saved.body.text).toContain(copy.readyOffline));
      expect(saved.body.text).not.toContain(copy.offlineFailed);
      const kiosk = await page(null, undefined, true, [], undefined, undefined, 'online', 'kiosk');
      expect(kiosk.body.text).not.toContain(copy.offlineFailed);
    });
  });
});

it('says first, in every language, what somebody without a backup card does', () => {
  const words: Record<string, readonly [key: string, card: string]> = {
    en: ['key', 'card'], tr: ['anahtar', 'kart'], am: ['ቁልፍ', 'ካርድ'], ar: ['مفتاح', 'بطاقة'], bn: ['চাবি', 'কার্ড'], es: ['clave', 'tarjeta'],
    fr: ['clé', 'carte'], ha: ['maɓalli', 'katin'], ht: ['kle', 'kat '], my: ['သော့', 'ကတ်'], prs: ['کلید', 'کارت'], ps: ['کیلي', 'کارت'], pt: ['chave', 'cartão'],
    ru: ['ключ', 'карточк'], so: ['fure', 'kaarka'], sw: ['ufunguo', 'kadi'], tl: ['susi', 'card'], uk: ['ключ', 'картк'],
  };
  expect(Object.keys(words).sort()).toEqual(Object.keys(strings).sort());
  for (const [language, [key, card]] of Object.entries(words)) {
    const { onlineWelcome: said } = strings[language as keyof typeof strings];
    expect(said, language).toContain(card);
    expect(said.indexOf(key), language).toBeGreaterThanOrEqual(0);
    expect(said.indexOf(key), language).toBeLessThan(said.indexOf(card));
  }
});
