/**
 * Node-side TESTNET helpers: keys, friendbot, DEX purchase, wasm upload, contract
 * deployment, contract calls, submission and Horizon effect reads. JS SDK only, no CLI.
 *
 * Not for the browser bundle: it talks to the network.
 */
import {
  Address,
  Asset,
  Keypair,
  Operation,
  TransactionBuilder,
  hash,
  Horizon,
  rpc,
  type Transaction,
  type xdr,
} from '@stellar/stellar-sdk';
import { TESTNET, USDC } from './network';

export const rpcServer = new rpc.Server(TESTNET.rpcUrl);
export const horizonServer = new Horizon.Server(TESTNET.horizonUrl);

const BASE_FEE = '1000';
const TX_TIMEOUT_SECONDS = 120;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export function newKeypair(): Keypair {
  return Keypair.random();
}

/** Fund a fresh account with 10,000 test XLM. Retries transient friendbot failures. */
export async function fundWithFriendbot(publicKey: string, attempts = 4): Promise<void> {
  let last = '';
  for (let i = 0; i < attempts; i++) {
    const res = await fetch(`${TESTNET.friendbotUrl}/?addr=${encodeURIComponent(publicKey)}`);
    if (res.ok) return;
    last = `${res.status} ${(await res.text()).slice(0, 300)}`;
    await sleep(2000 * (i + 1));
  }
  throw new Error(`friendbot failed for ${publicKey}: ${last}`);
}

export interface SubmitResult {
  hash: string;
  ledger: number;
  feeCharged: string;
  returnValue?: xdr.ScVal;
}

export class TxFailedError extends Error {
  constructor(
    message: string,
    readonly hash: string,
    readonly detail?: string,
  ) {
    super(message);
  }
}

/** Send a signed Soroban-capable transaction through RPC and wait for the final status. */
export async function submitAndWait(tx: Transaction, timeoutMs = 90_000): Promise<SubmitResult> {
  const sent = await rpcServer.sendTransaction(tx);
  if (sent.status === 'ERROR' || sent.status === 'DUPLICATE') {
    throw new TxFailedError(`send ${sent.status}`, sent.hash, sent.errorResult?.toXdr('base64'));
  }
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    await sleep(1500);
    const got = await rpcServer.getTransaction(sent.hash);
    if (got.status === rpc.Api.GetTransactionStatus.NOT_FOUND) continue;
    if (got.status === rpc.Api.GetTransactionStatus.SUCCESS) {
      return {
        hash: sent.hash,
        ledger: got.ledger,
        feeCharged: String(got.resultXdr.feeCharged),
        ...(got.returnValue ? { returnValue: got.returnValue } : {}),
      };
    }
    throw new TxFailedError(`transaction ${got.status}`, sent.hash, got.resultXdr?.toXdr('base64'));
  }
  throw new TxFailedError('timed out waiting for transaction', sent.hash);
}

async function builderFor(source: Keypair): Promise<TransactionBuilder> {
  const account = await rpcServer.getAccount(source.publicKey());
  return new TransactionBuilder(account, { fee: BASE_FEE, networkPassphrase: TESTNET.networkPassphrase }).setTimeout(
    TX_TIMEOUT_SECONDS,
  );
}

/** Simulate (record mode, source-account auth), sign with `source`, submit, wait. */
export async function prepareSignSubmit(source: Keypair, op: xdr.Operation): Promise<SubmitResult> {
  const tx = (await builderFor(source)).addOperation(op).build();
  const prepared = await rpcServer.prepareTransaction(tx);
  prepared.sign(source);
  return submitAndWait(prepared);
}

/**
 * Add a USDC trustline and buy `amount` USDC on the testnet DEX with XLM
 * (path payment to self). Classic operations, submitted through Horizon.
 */
export async function buyUsdc(owner: Keypair, amount: string, maxXlm: string): Promise<string> {
  const usdc = new Asset(USDC.code, USDC.issuer);
  const account = await horizonServer.loadAccount(owner.publicKey());
  const tx = new TransactionBuilder(account, { fee: BASE_FEE, networkPassphrase: TESTNET.networkPassphrase })
    .setTimeout(TX_TIMEOUT_SECONDS)
    .addOperation(Operation.changeTrust({ asset: usdc }))
    .addOperation(
      Operation.pathPaymentStrictReceive({
        sendAsset: Asset.native(),
        sendMax: maxXlm,
        destination: owner.publicKey(),
        destAsset: usdc,
        destAmount: amount,
        path: [],
      }),
    )
    .build();
  tx.sign(owner);
  try {
    const res = await horizonServer.submitTransaction(tx);
    return res.hash;
  } catch (e) {
    const extras = (e as { response?: { data?: { extras?: unknown } } }).response?.data?.extras;
    throw new Error(`DEX purchase failed: ${extras ? JSON.stringify(extras) : String(e)}`);
  }
}

/** Upload contract code. Returns the wasm hash (sha256 of the bytes). */
export async function uploadWasm(source: Keypair, wasm: Uint8Array): Promise<{ wasmHash: Uint8Array; tx: SubmitResult }> {
  const tx = await prepareSignSubmit(source, Operation.uploadContractWasm({ wasm }));
  return { wasmHash: hash(wasm), tx };
}

/** Deploy a new instance of uploaded code with a random salt. Returns the contract address. */
export async function deployContract(
  deployer: Keypair,
  wasmHash: Uint8Array,
): Promise<{ contractId: string; tx: SubmitResult }> {
  const salt = new Uint8Array(32);
  globalThis.crypto.getRandomValues(salt);
  const op = Operation.createCustomContract({ address: Address.fromString(deployer.publicKey()), wasmHash, salt });
  const tx = await prepareSignSubmit(deployer, op);
  if (!tx.returnValue) throw new Error('deploy returned no contract address');
  return { contractId: Address.fromScVal(tx.returnValue).toString(), tx };
}

/** Call a contract function where only the source account needs to authorize. */
export function invokeContract(
  source: Keypair,
  contract: string,
  fn: string,
  args: xdr.ScVal[],
): Promise<SubmitResult> {
  return prepareSignSubmit(source, Operation.invokeContractFunction({ contract, function: fn, args }));
}

export async function latestLedger(): Promise<number> {
  return (await rpcServer.getLatestLedger()).sequence;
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

async function horizonGet<T>(path: string): Promise<T> {
  const res = await fetch(TESTNET.horizonUrl + path);
  if (!res.ok) throw new Error(`Horizon ${res.status} for ${path}`);
  return (await res.json()) as T;
}

/** All effects of one transaction, as Horizon reports them. */
export async function transactionEffects(txHash: string): Promise<HorizonEffect[]> {
  const body = await horizonGet<{ _embedded: { records: HorizonEffect[] } }>(
    `/transactions/${txHash}/effects?limit=200`,
  );
  return body._embedded.records;
}

/** Hashes of the transactions that touched an account (oldest first). */
export async function accountTransactionHashes(account: string): Promise<string[]> {
  const body = await horizonGet<{ _embedded: { records: Array<{ hash: string }> } }>(
    `/accounts/${account}/transactions?limit=200&order=asc`,
  );
  return body._embedded.records.map((r) => r.hash);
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
