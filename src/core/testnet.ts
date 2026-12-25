/**
 * TESTNET helpers for scripts: friendbot, DEX purchase, SAC transfers, classic
 * payments and Horizon reads. Uses only the JS SDK and fetch; no CLI.
 */
import {
  Account,
  Address,
  Asset,
  Horizon,
  Keypair,
  Operation,
  TransactionBuilder,
  type Transaction,
  nativeToScVal,
  rpc,
  scValToNative,
  xdr,
} from '@stellar/stellar-sdk';
import { bytesToHex } from '@noble/hashes/utils.js';
import { answer, readAgain, validFor } from './again';
import { bestStrictReceivePath, type ChosenPath, type StrictReceiveRecord } from './dex';
import { TESTNET, USDC, XLM_SAC, fromStroops, toStroops } from './network';
import { signWithRoom } from './rent';
import { submitAndWait, transactionOutcome, type SubmitResult } from './submit';

export { TxFailedError, type SubmitResult } from './submit';

export const rpcServer = new rpc.Server(TESTNET.rpcUrl);
export const horizonServer = new Horizon.Server(TESTNET.horizonUrl);

const BASE_FEE = '1000';
/** How long to look for a classic transaction when Horizon gave no result for it. */
const LOST_MS = 30_000;
/** How long the plain payment of the comparison may wait. */
const PLAIN_SECONDS = 60;
/** After this no further attempt is made at friendbot. */
const FRIENDBOT_MS = 45_000;

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
export const usdcAsset = () => new Asset(USDC.code, USDC.issuer);

/** Fund a fresh account with test XLM. Retries transient friendbot failures. */
export async function fundWithFriendbot(publicKey: string, attempts = 4): Promise<void> {
  let last = '';
  const started = Date.now();
  for (let i = 0; i < attempts && Date.now() - started < FRIENDBOT_MS; i++) {
    try {
      const res = await answer(fetch(`${TESTNET.friendbotUrl}/?addr=${encodeURIComponent(publicKey)}`));
      if (res.ok) return;
      last = `${res.status} ${(await answer(res.text())).slice(0, 300)}`;
    } catch (e) {
      last = String(e);
    }
    // The answer can be lost after the account was opened. Friendbot then refuses to open it again.
    if (await accountExists(publicKey).catch(() => false)) return;
    await sleep(2000 * (i + 1));
  }
  throw new Error(`friendbot failed for ${publicKey}: ${last}`);
}

async function horizonGet<T>(path: string): Promise<T> {
  const res = await answer(fetch(TESTNET.horizonUrl + path));
  if (!res.ok) throw new Error(`Horizon ${res.status} for ${path}`);
  return (await answer(res.json())) as T;
}

/** Ask Horizon how much XLM buys exactly `amount` USDC, and pick the cheapest path. */
export async function quoteUsdcInXlm(amount: string, slippageBps = 500): Promise<ChosenPath> {
  const q = new URLSearchParams({
    source_assets: 'native',
    destination_asset_type: 'credit_alphanum4',
    destination_asset_code: USDC.code,
    destination_asset_issuer: USDC.issuer,
    destination_amount: amount,
  });
  const body = await readAgain(() => horizonGet<{ _embedded: { records: StrictReceiveRecord[] } }>(`/paths/strict-receive?${q}`));
  return bestStrictReceivePath(body._embedded.records, slippageBps);
}

type LoadedAccount = Awaited<ReturnType<typeof horizonServer.loadAccount>>;
const loadAccount = (owner: Keypair): Promise<LoadedAccount> => readAgain(() => horizonServer.loadAccount(owner.publicKey()));
const usdcLine = ({ balances }: LoadedAccount) => balances.find(
  (b) => 'asset_code' in b && b.asset_code === USDC.code && 'asset_issuer' in b && b.asset_issuer === USDC.issuer,
);

/**
 * Buy what is missing to `want`, or nothing. The balance and the number of the next transaction come from one
 * answer: when an earlier purchase lands after it, the number is used up and the ledger refuses this one.
 */
export async function buyUsdcUpTo(owner: Keypair, want: bigint): Promise<{ hash: string } | null> {
  const account = await loadAccount(owner);
  const have = toStroops(usdcLine(account)?.balance ?? '0');
  return have >= want ? null : buyUsdc(owner, fromStroops(want - have), account);
}

/**
 * Add a USDC trustline (if missing) and buy exactly `amount` USDC on the testnet DEX
 * with XLM. `sendMax` comes from Horizon's quote plus slippage, never a constant.
 */
export async function buyUsdc(owner: Keypair, amount: string, known?: LoadedAccount): Promise<{ hash: string; quote: ChosenPath }> {
  const usdc = usdcAsset();
  const quote = await quoteUsdcInXlm(amount);
  const account = known ?? await loadAccount(owner);
  const hasTrustline = !!usdcLine(account);
  const b = new TransactionBuilder(account, { fee: BASE_FEE, networkPassphrase: TESTNET.networkPassphrase, timebounds: await validFor(rpcServer) });
  if (!hasTrustline) b.addOperation(Operation.changeTrust({ asset: usdc }));
  b.addOperation(
    Operation.pathPaymentStrictReceive({
      sendAsset: Asset.native(),
      sendMax: quote.sendMax,
      destination: owner.publicKey(),
      destAsset: usdc,
      destAmount: amount,
      path: quote.path.map((p) => (p === 'native' ? Asset.native() : new Asset(p.code, p.issuer))),
    }),
  );
  const tx = b.build();
  tx.sign(owner);
  try {
    return { ...await submitToHorizon(tx), quote };
  } catch (e) {
    throw new Error(`DEX purchase failed: ${horizonErrorText(e)}`);
  }
}

/** What the ledger says about a transaction that Horizon gave no result for, or nothing when it is not there. */
const lookUp = (tx: Transaction) => waitFor(() => horizonTransaction(bytesToHex(tx.hash())), () => true, LOST_MS).catch(() => undefined);

/** Send a classic transaction once. When Horizon gives no result for it, ask for it by its hash instead of sending it again. */
async function submitToHorizon(tx: Transaction): Promise<{ hash: string }> {
  try {
    // Every destination here is an account of the organisation itself: there is no memo to ask about.
    return { hash: (await horizonServer.submitTransaction(tx, { skipMemoRequiredCheck: true })).hash };
  } catch (e) {
    if (resultCodes(e)) throw e;
    const found = await lookUp(tx);
    if (!found?.successful) throw e;
    return { hash: found.hash };
  }
}

/**
 * Sign and submit a classic transaction from `owner` (who pays the fee) through Horizon.
 * `fee` is the per-operation inclusion fee in stroops.
 */
export async function submitClassic(
  owner: Keypair,
  ops: xdr.Operation[],
  opts: { fee?: string } = {},
): Promise<{ hash: string }> {
  const account = await readAgain(() => horizonServer.loadAccount(owner.publicKey()));
  const b = new TransactionBuilder(account, { fee: opts.fee ?? BASE_FEE, networkPassphrase: TESTNET.networkPassphrase, timebounds: await validFor(rpcServer) });
  for (const op of ops) b.addOperation(op);
  const tx = b.build();
  tx.sign(owner);
  try {
    return await submitToHorizon(tx);
  } catch (e) {
    throw new Error(`classic transaction failed: ${horizonErrorText(e)}`);
  }
}

function resultCodes(e: unknown): ClassicSubmitOutcome['resultCodes'] {
  return (e as { response?: { data?: { extras?: { result_codes?: ClassicSubmitOutcome['resultCodes'] } } } }).response?.data?.extras?.result_codes;
}

export function horizonErrorText(e: unknown): string {
  const extras = (e as { response?: { data?: { extras?: unknown } } }).response?.data?.extras;
  return extras ? JSON.stringify(extras) : String(e);
}

/** SAC `transfer(from, to, amount)` where `from` is the source account, read before anything the amount depends on. */
export async function sacTransfer(from: Keypair, sac: string, to: string, amountStroops: bigint, known?: Account): Promise<SubmitResult> {
  const source = known ?? await readAgain(() => rpcServer.getAccount(from.publicKey()));
  const tx = new TransactionBuilder(source, { fee: BASE_FEE, networkPassphrase: TESTNET.networkPassphrase, timebounds: await validFor(rpcServer) })
    .addOperation(
      Operation.invokeContractFunction({
        contract: sac,
        function: 'transfer',
        args: [
          Address.fromString(from.publicKey()).toScVal(),
          Address.fromString(to).toScVal(),
          nativeToScVal(amountStroops, { type: 'i128' }),
        ],
      }),
    )
    .build();
  return submitAndWait(rpcServer, await signWithRoom(rpcServer, tx, from, sac === XLM_SAC ? amountStroops : 0n));
}

/** Balance of `holder` in a SAC, in stroops (works for G and C addresses). */
export async function sacBalance(sac: string, holder: string): Promise<bigint> {
  const tx = new TransactionBuilder(new Account(READ_SOURCE, '0'), { fee: '100', networkPassphrase: TESTNET.networkPassphrase })
    .setTimeout(0)
    .addOperation(
      Operation.invokeContractFunction({ contract: sac, function: 'balance', args: [Address.fromString(holder).toScVal()] }),
    )
    .build();
  const sim = await readAgain(() => rpcServer.simulateTransaction(tx));
  if (rpc.Api.isSimulationError(sim)) throw new Error(`balance simulation failed: ${sim.error.split('\n')[0]}`);
  const v = (sim as rpc.Api.SimulateTransactionSuccessResponse).result?.retval;
  if (!v) throw new Error('balance returned nothing');
  return BigInt(scValToNative(v) as bigint);
}

/** Source of read-only simulations; it never has to exist. */
const READ_SOURCE = 'GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF';

export interface ClassicSubmitOutcome {
  hash: string;
  /** Horizon's answer to the submission (status code and result codes when it failed). */
  submitStatus: 'success' | 'failed';
  resultCodes?: { transaction?: string; operations?: string[] };
}

/**
 * Plain classic USDC `payment`. The result is returned even when the transaction
 * fails on-ledger (for example `op_no_destination`): it is still recorded and pays its fee.
 * When the answer is lost it is looked for until its time is over, so it cannot arrive after this gave up.
 */
export async function classicUsdcPayment(from: Keypair, to: string, amount: string): Promise<ClassicSubmitOutcome> {
  const account = await loadAccount(from);
  const beforeLedger = (await readAgain(() => rpcServer.getLatestLedger())).sequence;
  const timebounds = await validFor(rpcServer, PLAIN_SECONDS);
  const over = Date.now() + PLAIN_SECONDS * 1000 + LOST_MS;
  const tx = new TransactionBuilder(account, { fee: BASE_FEE, networkPassphrase: TESTNET.networkPassphrase, timebounds })
    .addOperation(Operation.payment({ destination: to, asset: usdcAsset(), amount }))
    .build();
  tx.sign(from);
  const hash = bytesToHex(tx.hash());
  try {
    // The address has no account yet, so there is no memo to ask about.
    await horizonServer.submitTransaction(tx, { skipMemoRequiredCheck: true });
    return { hash, submitStatus: 'success' };
  } catch (e) {
    const codes = resultCodes(e);
    if (codes) return { hash, submitStatus: 'failed', resultCodes: codes };
    for (;;) {
      const outcome = await transactionOutcome(rpcServer, { hash, beforeLedger, maxTime: timebounds.maxTime }).catch(() => 'unknown' as const);
      if (outcome === 'success' || outcome === 'failed') return { hash, submitStatus: outcome };
      if (outcome === 'expired' || Date.now() > over) throw new Error(`classic payment submission failed: ${horizonErrorText(e)}`);
      await sleep(2000);
    }
  }
}

export interface HorizonEffect {
  id: string;
  type: string;
  account: string;
  amount?: string;
  starting_balance?: string;
  asset_type?: string;
  asset_code?: string;
  asset_issuer?: string;
}

/** All effects of one transaction, as Horizon reports them (follows pagination). */
export async function transactionEffects(txHash: string): Promise<HorizonEffect[]> {
  const out: HorizonEffect[] = [];
  let path = `/transactions/${txHash}/effects?limit=200&order=asc`;
  for (let page = 0; page < 20; page++) {
    const body = await horizonGet<{ _embedded: { records: HorizonEffect[] }; _links: { next: { href: string } } }>(path);
    out.push(...body._embedded.records);
    if (body._embedded.records.length < 200) break;
    path = body._links.next.href.replace(TESTNET.horizonUrl, '');
  }
  return out;
}

export interface HorizonTransaction {
  hash: string;
  successful: boolean;
  ledger: number;
  /** Closing time of the ledger. */
  created_at: string;
  result_xdr: string;
  operation_count: number;
  source_account: string;
  /** Account that paid the fee (differs from the source only for fee-bumps). */
  fee_account: string;
  fee_charged: string;
  memo_type?: string;
  memo?: string;
}

export function horizonTransaction(txHash: string): Promise<HorizonTransaction> {
  return horizonGet<HorizonTransaction>(`/transactions/${txHash}`);
}

/** Result code names of a transaction's operations, Horizon style (`op_no_destination`). */
export function operationResultCodes(resultXdr: string): string[] {
  const result = xdr.TransactionResult.fromXdr(resultXdr, 'base64');
  const r = result.result;
  if (r.type !== 'txFailed' && r.type !== 'txSuccess') return [];
  return r.results.map((op) => {
    if (op.type !== 'opInner') return op.type;
    const inner = op.tr;
    const sub = (inner as unknown as { value: { type: string } }).value;
    return horizonCode(sub.type);
  });
}

/** `paymentNoDestination` -> `op_no_destination` (Horizon naming). */
function horizonCode(name: string): string {
  const stripped = name.replace(/^(payment|createAccount|changeTrust|pathPaymentStrictReceive|invokeHostFunction)/, '');
  return 'op_' + stripped.replace(/([a-z0-9])([A-Z])/g, '$1_$2').toLowerCase();
}

/** Hashes of the successful transactions that touched an account (oldest first). */
export async function accountTransactionHashes(account: string): Promise<string[]> {
  const body = await horizonGet<{ _embedded: { records: Array<{ hash: string }> } }>(
    `/accounts/${account}/transactions?limit=200&order=asc`,
  );
  return body._embedded.records.map((r) => r.hash);
}

/** Classic USDC balance of an account as Horizon prints it, or null without a trustline. */
export async function usdcBalance(account: string): Promise<string | null> {
  const a = await readAgain(() => horizonGet<{ balances: Array<{ asset_code?: string; asset_issuer?: string; balance: string }> }>(
    `/accounts/${account}`,
  ));
  const b = a.balances.find((x) => x.asset_code === USDC.code && x.asset_issuer === USDC.issuer);
  return b ? b.balance : null;
}

export async function accountExists(account: string): Promise<boolean> {
  return readAgain(async () => {
    const res = await fetch(`${TESTNET.horizonUrl}/accounts/${account}`);
    if (!res.ok && res.status !== 404) throw new Error(`Horizon ${res.status} for account ${account}`);
    return res.ok;
  });
}

/** Retry a Horizon read until it satisfies `ok` (Horizon ingests a few seconds behind RPC). */
export async function waitFor<T>(read: () => Promise<T>, ok: (v: T) => boolean, timeoutMs = 60_000): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  let last: T | undefined;
  let lastErr: unknown;
  while (Date.now() < deadline) {
    try {
      last = await read();
      if (ok(last)) return last;
    } catch (e) {
      lastErr = e;
    }
    await sleep(2000);
  }
  if (last !== undefined) return last;
  throw lastErr ?? new Error('waitFor timed out');
}

export async function latestLedger(): Promise<number> {
  return (await rpcServer.getLatestLedger()).sequence;
}
