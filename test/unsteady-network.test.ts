/** What the app does when the network drops an answer, gives none, or tells another time than this computer. */
import { Account, Keypair, rpc, type Transaction } from '@stellar/stellar-sdk';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { readAgain, validFor } from '../src/core/again';
import { Disburser, SimulationFailed } from '../src/core/disburser';
import { openHandoff } from '../src/core/handoff';
import { TESTNET, USDC } from '../src/core/network';
import { submitAndWait, transactionOutcome, TxUnknownError } from '../src/core/submit';
import { accountExists, buyUsdc, classicUsdcPayment, fundWithFriendbot, horizonServer, rpcServer, usdcBalance } from '../src/core/testnet';
import { runSetupStep } from '../src/core/org-setup';
import { latestLedgerReference } from '../src/org/chain';
import { explainError, isNetworkTrouble } from '../src/org/errors';
import { copy } from '../src/org/strings';

const hash = 'ab'.repeat(32);
const tx = { hash: () => Buffer.from(hash, 'hex') } as unknown as Transaction;
const server = (methods: object) => methods as rpc.Server;
const landed = { status: 'SUCCESS', txHash: hash, ledger: 20, resultXdr: { feeCharged: 1n } };
const missing = { status: 'NOT_FOUND', txHash: hash };
const dropped = () => new TypeError('Failed to fetch');
const never = () => new Promise<never>(() => {});

beforeEach(() => { vi.useFakeTimers({ now: Date.UTC(2026, 11, 25, 12) }); });
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

/** Runs `job` and says how it ended and after how many seconds of the clock. */
async function outcome<T>(job: Promise<T>) {
  const started = Date.now();
  let ended: { value?: T; error?: unknown; seconds: number } | undefined;
  job.then((value) => { ended = { value, seconds: (Date.now() - started) / 1000 }; }, (error: unknown) => { ended = { error, seconds: (Date.now() - started) / 1000 }; });
  for (let i = 0; i < 400 && !ended; i++) await vi.advanceTimersByTimeAsync(500);
  return ended ?? { seconds: Infinity, error: 'still waiting' };
}

it('keeps asking for a transaction when one of the answers is dropped or never comes', async () => {
  const sendTransaction = vi.fn(async () => ({ status: 'PENDING', hash }));
  const getTransaction = vi.fn().mockRejectedValueOnce(dropped()).mockImplementationOnce(never).mockResolvedValueOnce(missing).mockResolvedValue(landed);
  expect(await outcome(submitAndWait(server({ sendTransaction, getTransaction }), tx))).toMatchObject({ value: { hash, ledger: 20 } });
  expect(sendTransaction).toHaveBeenCalledTimes(1);
});

it('asks for a transaction by its hash when the answer to sending it is lost, and never sends it again', async () => {
  for (const lost of [async () => { throw dropped(); }, never]) {
    const sendTransaction = vi.fn(lost);
    const getTransaction = vi.fn().mockResolvedValueOnce(missing).mockResolvedValue(landed);
    expect(await outcome(submitAndWait(server({ sendTransaction, getTransaction }), tx))).toMatchObject({ value: { hash } });
    expect(getTransaction).toHaveBeenCalledWith(hash);
    expect(sendTransaction).toHaveBeenCalledTimes(1);
  }
  const nowhere = await outcome(submitAndWait(server({ sendTransaction: async () => { throw dropped(); }, getTransaction: async () => missing }), tx));
  expect(nowhere.error).toBeInstanceOf(TxUnknownError);
  expect(nowhere.seconds).toBeLessThan(25);
});

it('reads again what the network dropped, and gives up on one that never answers', async () => {
  const read = vi.fn().mockRejectedValueOnce(dropped()).mockRejectedValueOnce(dropped()).mockResolvedValue('here');
  expect(await outcome(readAgain(read))).toMatchObject({ value: 'here' });
  const silent = await outcome(readAgain(never));
  expect(silent.seconds).toBeLessThan(55);
  // A network that takes 25 seconds for every answer is slow, not silent.
  const slow = () => new Promise<string>((resolve) => { setTimeout(() => resolve('here'), 25_000); });
  expect(await outcome(readAgain(slow))).toMatchObject({ value: 'here' });
  expect(explainError(silent.error)).toMatchObject({ name: 'NetworkError' });
});

it('takes the time of the network when the clock of this computer is behind', async () => {
  const now = Date.now() / 1000;
  const at = (closeTime: number) => validFor(server({ getLatestLedger: async () => ({ closeTime: String(closeTime) }) }));
  expect((await at(now + 300)).maxTime).toBe(now + 300 + 120);
  // The clock is right, and the last ledger closed some seconds ago or the node lags.
  expect((await at(now - 6)).maxTime).toBe(now + 120);
  expect((await at(now - 90)).maxTime).toBe(now + 120);
  expect((await validFor(server({ getLatestLedger: async () => { throw dropped(); } }))).maxTime).toBe(now + 120);
  // An hour ahead, a payment whose answer is lost would stay open for an hour.
  expect((await at(now - 3600)).maxTime).toBe(now - 3600 + 120);
  // The clock is a detail: nobody waits long for it.
  const silent = await outcome(validFor(server({ getLatestLedger: never })));
  expect(silent.seconds).toBeLessThanOrEqual(6);
});

it('sends a purchase with that time', async () => {
  const late = Date.now() / 1000 + 300;
  vi.spyOn(rpcServer, 'getLatestLedger').mockResolvedValue({ closeTime: String(late) } as never);
  const { submit } = market();
  submit.mockResolvedValue({ hash } as never);
  await outcome(buyUsdc(Keypair.random(), '510'));
  expect(Number((submit.mock.calls[0]![0] as Transaction).timeBounds!.maxTime)).toBe(late + 120);
});

it('asks again for a payment that is still looked for, although one answer never comes', async () => {
  const got = { ...landed, latestLedger: 30, oldestLedger: 1, latestLedgerCloseTime: 1 };
  const getTransaction = vi.fn().mockImplementationOnce(never).mockResolvedValue(got);
  const look = () => outcome(transactionOutcome(server({ getTransaction }), { hash, beforeLedger: 10, maxTime: 200 }));
  const first = await look();
  expect(first.error).toBeInstanceOf(Error);
  expect(first.seconds).toBeLessThan(60);
  expect(await look()).toMatchObject({ value: 'success' });
});

/** A test market that sells USDC, and what is asked of Horizon. */
function market(records: object[] = [{ source_asset_type: 'native', source_amount: '275.0000000', destination_amount: '510.0000000', path: [] }], found?: (path: string) => object | undefined) {
  vi.spyOn(horizonServer, 'loadAccount').mockImplementation(async (id) => Object.assign(new Account(id, '1'), { balances: [] }) as never);
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    const body = url.includes('/paths/') ? { _embedded: { records } } : found?.(new URL(url).pathname);
    return { ok: !!body, status: body ? 200 : 404, json: async () => body, text: async () => '' };
  }));
  return { submit: vi.spyOn(horizonServer, 'submitTransaction') };
}

it('looks for a purchase whose answer was lost, and never sends it twice', async () => {
  const { submit } = market(undefined, (path) => (path.startsWith('/transactions/') ? { hash: path.split('/')[2], successful: true } : undefined));
  submit.mockRejectedValue(Object.assign(new Error('Request failed with status code 504'), { response: { status: 504, data: {} } }));
  const { value } = await outcome(buyUsdc(Keypair.random(), '510'));
  expect(value?.hash).toMatch(/^[0-9a-f]{64}$/);
  expect(submit).toHaveBeenCalledTimes(1);
});

it('looks for the plain payment until it can no longer arrive, and never sends it twice', async () => {
  const ledger = () => ({ oldestLedger: 1, latestLedger: 50, latestLedgerCloseTime: Date.now() / 1000 });
  vi.spyOn(rpcServer, 'getLatestLedger').mockImplementation(async () => ({ sequence: 10, closeTime: String(Date.now() / 1000) }) as never);
  const pay = async (answer: (hash: string) => object) => {
    const { submit } = market();
    submit.mockClear().mockRejectedValue(dropped());
    vi.spyOn(rpcServer, 'getTransaction').mockImplementation(async (id) => ({ ...ledger(), txHash: id, ...answer(id) }) as never);
    const ended = await outcome(classicUsdcPayment(Keypair.random(), Keypair.random().publicKey(), '5'));
    expect(submit).toHaveBeenCalledTimes(1);
    return { ...ended, until: Number((submit.mock.calls[0]![0] as Transaction).timeBounds!.maxTime) };
  };
  expect((await pay(() => ({ status: 'FAILED' }))).value).toMatchObject({ submitStatus: 'failed', hash: expect.stringMatching(/^[0-9a-f]{64}$/) });
  // It turns up late, after a minute nearly.
  const from = Date.now();
  expect((await pay(() => ({ status: Date.now() - from > 50_000 ? 'SUCCESS' : 'NOT_FOUND' }))).value).toMatchObject({ submitStatus: 'success' });
  const lost = await pay(() => ({ status: 'NOT_FOUND' }));
  expect(lost.error).toBeInstanceOf(Error);
  expect(Date.now() / 1000).toBeGreaterThan(lost.until);
  expect(lost.seconds).toBeLessThan(100);
});

it('says in plain words that the test market has no USDC, and offers the recorded run', async () => {
  const refused = Object.assign(new Error('Transaction Failed'), { response: { data: { extras: { envelope_xdr: 'AAAA', result_codes: { transaction: 'tx_failed', operations: ['op_success', 'op_too_few_offers'] } } } } });
  const { submit } = market();
  submit.mockRejectedValue(refused);
  const failures = [(await outcome(buyUsdc(Keypair.random(), '510'))).error];
  market([]);
  failures.push((await outcome(buyUsdc(Keypair.random(), '510'))).error);
  for (const error of failures) {
    const said = explainError(error);
    expect(said.text).toBe(copy.noTestUsdc);
    expect(isNetworkTrouble(said)).toBe(true);
  }
});

it('names what stopped a purchase: too little XLM, or too much time', async () => {
  const { submit } = market();
  const refuse = (codes: object) => submit.mockRejectedValue(Object.assign(new Error('Transaction Failed'), { response: { data: { extras: { result_codes: codes } } } }));
  refuse({ transaction: 'tx_failed', operations: ['op_success', 'op_underfunded'] });
  expect(explainError((await outcome(buyUsdc(Keypair.random(), '510'))).error)).toMatchObject({ name: 'NetworkTooExpensive', text: copy.usdcTooDear });
  refuse({ transaction: 'tx_too_late' });
  expect(explainError((await outcome(buyUsdc(Keypair.random(), '510'))).error)).toMatchObject({ name: 'NetworkError', text: copy.tooLate });
});

it('does not take a purchase for done that the ledger refused', async () => {
  const { submit } = market(undefined, (path) => (path.startsWith('/transactions/') ? { hash: path.split('/')[2], successful: false } : undefined));
  submit.mockRejectedValue(dropped());
  expect((await outcome(buyUsdc(Keypair.random(), '510'))).error).toBeInstanceOf(Error);
});

it('buys nothing more when the first purchase lands while the next attempt is prepared', async () => {
  const admin = Keypair.random();
  const { submit } = market();
  let landedNow = false;
  const account = () => Object.assign(new Account(admin.publicKey(), landedNow ? '2' : '1'), { balances: landedNow ? [{ asset_code: USDC.code, asset_issuer: USDC.issuer, balance: '510.0000000' }] : [] });
  const held = { ok: true, status: 200, json: async () => ({ balances: account().balances }), text: async () => '' };
  const paths = globalThis.fetch;
  // What is asked first sees the account before the purchase, everything later sees it after.
  vi.stubGlobal('fetch', async (url: string) => { if (!url.includes('/accounts/')) return paths(url); const before = { ...held, json: ((b) => async () => b)(await held.json()) }; landedNow = true; return before; });
  vi.spyOn(horizonServer, 'loadAccount').mockImplementation(async () => { const before = account(); landedNow = true; return before as never; });
  submit.mockResolvedValue({ hash } as never);
  await outcome(runSetupStep('buy-usdc', { keys: { admin, sender: admin, officer: admin }, loadWasm: never }));
  // Its number is the one the first purchase used, so the ledger refuses it.
  for (const [sent] of submit.mock.calls) expect((sent as Transaction).sequence).toBe('2');
});

it('gives up on a body that never comes, and asks again after one refusal', async () => {
  const silentBody = { ok: true, status: 200, json: never, text: never };
  vi.stubGlobal('fetch', vi.fn(async () => silentBody));
  expect((await outcome(latestLedgerReference())).seconds).toBeLessThan(60);
  vi.stubGlobal('fetch', vi.fn(async (url: string) => (url.startsWith(TESTNET.friendbotUrl) ? { ...silentBody, ok: false, status: 500 } : { ok: false, status: 404 })));
  const refused = await outcome(fundWithFriendbot(Keypair.random().publicKey()));
  expect(refused.error).toBeInstanceOf(Error);
  expect(refused.seconds).toBeLessThan(90);
  const body = { balances: [] };
  for (const read of [accountExists, usdcBalance]) for (const status of [429, 503]) {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, status: 200, json: async () => body })).mockImplementationOnce(async () => ({ ok: false, status, json: async () => body })));
    expect((await outcome<unknown>(read(USDC.issuer))).error).toBeUndefined();
  }
});

it('counts an account that friendbot opened although its answer was lost', async () => {
  const asked: string[] = [];
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    asked.push(new URL(url).hostname);
    if (url.startsWith(TESTNET.friendbotUrl)) throw dropped();
    return { ok: true, status: 200, json: async () => ({}), text: async () => '' };
  }));
  expect((await outcome(fundWithFriendbot(Keypair.random().publicKey()))).error).toBeUndefined();
  expect(asked.filter((host) => host === new URL(TESTNET.friendbotUrl).hostname)).toHaveLength(1);
});

it('does not call the organisation gone when one node has no contract', () => {
  for (const error of [new SimulationFailed('record', 'HostError: Error(Storage, MissingValue)\n\nEvent log'), new Error('HostError: Error(Storage, MissingValue)')]) {
    expect(explainError(error)).toMatchObject({ name: 'OrganisationGone', text: copy.contractNotFound });
  }
});

it('hands a registration over without BroadcastChannel where the browser refuses it', () => {
  vi.stubGlobal('BroadcastChannel', class { constructor() { throw new Error('The operation is insecure.'); } });
  const listen = vi.fn();
  vi.stubGlobal('window', { addEventListener: listen, removeEventListener: () => {}, localStorage: { setItem: () => {} } });
  expect(() => openHandoff(() => {}).post({ type: 'ping', id: '1' })).not.toThrow();
  expect(listen).toHaveBeenCalledWith('storage', expect.any(Function));
});
