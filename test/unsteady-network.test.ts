/** What the app does when the network drops an answer, gives none, or tells another time than this computer. */
import { Account, Keypair, rpc, type Transaction } from '@stellar/stellar-sdk';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { readAgain, validFor } from '../src/core/again';
import { Disburser, SimulationFailed } from '../src/core/disburser';
import { openHandoff } from '../src/core/handoff';
import { TESTNET, USDC } from '../src/core/network';
import { submitAndWait, TxUnknownError } from '../src/core/submit';
import { buyUsdc, classicUsdcPayment, fundWithFriendbot, horizonServer, rpcServer } from '../src/core/testnet';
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
  expect(silent.seconds).toBeLessThan(50);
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
});

it('sends a contract call and a purchase with that time', async () => {
  const late = Date.now() / 1000 + 300;
  const sender = Keypair.random();
  const simulateTransaction = vi.fn<(tx: Transaction) => unknown>().mockResolvedValue({ error: 'stop here' });
  const client = new Disburser({
    server: server({ getAccount: async () => new Account(sender.publicKey(), '1'), simulateTransaction, getLatestLedger: async () => ({ closeTime: String(late) }) }),
    contractId: USDC.sac, networkPassphrase: TESTNET.networkPassphrase,
  });
  expect((await outcome(client.prepareAdminCall('unbind', [], { admin: sender }))).error).toBeInstanceOf(SimulationFailed);
  expect(Number(simulateTransaction.mock.calls[0]![0].timeBounds!.maxTime)).toBe(late + 120);

  vi.spyOn(rpcServer, 'getLatestLedger').mockResolvedValue({ closeTime: String(late) } as never);
  const { submit } = market();
  submit.mockResolvedValue({ hash } as never);
  await outcome(buyUsdc(sender, '510'));
  expect(Number((submit.mock.calls[0]![0] as Transaction).timeBounds!.maxTime)).toBe(late + 120);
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

it('finds the refused plain payment on the ledger when the answer to it was lost', async () => {
  const { submit } = market(undefined, (path) => (path.startsWith('/transactions/') ? { hash: path.split('/')[2], successful: false } : undefined));
  submit.mockRejectedValue(dropped());
  const { value } = await outcome(classicUsdcPayment(Keypair.random(), Keypair.random().publicKey(), '5'));
  expect(value).toMatchObject({ submitStatus: 'failed', hash: expect.stringMatching(/^[0-9a-f]{64}$/) });
  expect(submit).toHaveBeenCalledTimes(1);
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

it('says that the test network was reset when the contract is no longer there', () => {
  for (const error of [new SimulationFailed('record', 'HostError: Error(Storage, MissingValue)\n\nEvent log'), new Error('HostError: Error(Storage, MissingValue)')]) {
    expect(explainError(error)).toMatchObject({ name: 'OrganisationGone', text: copy.organisationGone });
  }
});

it('hands a registration over without BroadcastChannel where the browser refuses it', () => {
  vi.stubGlobal('BroadcastChannel', class { constructor() { throw new Error('The operation is insecure.'); } });
  const listen = vi.fn();
  vi.stubGlobal('window', { addEventListener: listen, removeEventListener: () => {}, localStorage: { setItem: () => {} } });
  expect(() => openHandoff(() => {}).post({ type: 'ping', id: '1' })).not.toThrow();
  expect(listen).toHaveBeenCalledWith('storage', expect.any(Function));
});
