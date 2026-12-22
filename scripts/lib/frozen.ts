/**
 * Ledger records kept in the repository, so the evidence can be checked after the test network is
 * reset or unreachable. Checking uses only the files. What ties them to the network is the hash of each
 * ledger header, which any other copy of testnet's history also holds.
 */
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { Address, FeeBumpTransaction, Keypair, TransactionBuilder, hash, scValToNative, xdr, type Transaction } from '@stellar/stellar-sdk';
import type { EffectRecord } from '../../src/core/effects';
import { authEntryAddress } from '../../src/core/disburser';
import { readHostFailure, type HostFailure } from '../../src/core/host-errors';
import { TESTNET, USDC, fromStroops, toStroops } from '../../src/core/network';
import { decodeRegistrationToken, encodeRegistrationToken } from '../../src/core/token';

export const FROZEN_DIR = resolve(import.meta.dirname, '..', '..', 'docs', 'ledger');

export interface FrozenTransaction {
  /** Horizon's answers, unchanged. */
  transaction: { hash: string; ledger: number; successful: boolean; fee_charged: string; source_account: string; envelope_xdr: string; result_xdr: string; created_at: string };
  effects: { _embedded: { records: EffectRecord[] } };
  /** Stellar RPC's `getTransaction` answer, unchanged. */
  rpc: { status: string; ledger: number; resultMetaXdr: string; diagnosticEventsXdr?: string[] };
  /** From RPC's `getLedgers`: the header, and the results of every transaction in that ledger. */
  ledger: { sequence: number; hash: string; headerXdr: string; resultSetXdr: string };
}

export interface CheckedTransaction {
  hash: string;
  ledger: number;
  closedAt: string;
  successful: boolean;
  feeStroops: number;
  resultCode: string;
  /** USDC paid: from the events a contract call's result commits to, or from the signed payment itself. */
  payments: Array<{ to: string; amount: string }>;
  /** Addresses with a valid signature in this transaction that covers `USDC_SAC.trust(address)` and nothing else. */
  trustOnly: string[];
  effects: EffectRecord[];
  failure?: HostFailure;
}

const hex = (value: Uint8Array | { toXdr(): Uint8Array }) => Buffer.from(value instanceof Uint8Array ? value : value.toXdr()).toString('hex');
const sha256 = (value: { toXdr(): Uint8Array }) => hex(hash(value.toXdr()));

function same(what: string, a: unknown, b: unknown): void {
  if (a !== b) throw new Error(`${what}: ${String(a)} is not ${String(b)}`);
}

/** The account that a transaction spends from has signed it. */
function signedBy(tx: Transaction | FeeBumpTransaction, account: string): void {
  const key = Keypair.fromPublicKey(account);
  if (!tx.signatures.some(({ signature }) => key.verify(tx.hash(), signature.toXdr().slice(4)))) throw new Error(`the envelope has no valid signature of ${account}`);
}

function meta(record: FrozenTransaction) {
  const parsed = xdr.TransactionMeta.fromXdr(record.rpc.resultMetaXdr, 'base64');
  if (parsed.type !== 'v4') throw new Error(`unexpected metadata version ${parsed.type}`);
  return parsed.v4;
}

/** USDC transfer events of one operation. A SEP-41 transfer names both parties in its topics. */
function usdcTransfers(events: readonly xdr.ContractEvent[]): CheckedTransaction['payments'] {
  return events.flatMap((event) => {
    if (!event.contractId || Address.contract(Buffer.from(event.contractId.toXdr())).toString() !== USDC.sac || event.body.type !== 'v0') return [];
    const [name, , to] = event.body.v0.topics.map((topic) => scValToNative(topic) as unknown);
    if (name !== 'transfer') return [];
    const data = scValToNative(event.body.v0.data) as bigint | { amount: bigint };
    return [{ to: String(to), amount: fromStroops(typeof data === 'bigint' ? data : data.amount) }];
  });
}

/**
 * Follow one record from the signed envelope to the ledger header:
 * envelope → transaction hash → its result among the ledger's results → the header's result hash → the header's hash.
 * A successful contract call's result also commits to the call's events. Throws at the first link that does not hold.
 */
export function checkFrozen(expectedHash: string, record: FrozenTransaction): CheckedTransaction {
  const { transaction, ledger } = record;
  same('recorded hash', transaction.hash, expectedHash);
  const tx = TransactionBuilder.fromXDR(transaction.envelope_xdr, TESTNET.networkPassphrase);
  same('hash of the signed envelope', hex(tx.hash()), expectedHash);
  /** The transaction that does the work. A fee-bump envelope only pays for the one inside it. */
  const inner = tx instanceof FeeBumpTransaction ? tx.innerTransaction : tx;
  if (tx instanceof FeeBumpTransaction) signedBy(tx, tx.feeSource);
  signedBy(inner, inner.source);

  const header = xdr.LedgerHeader.fromXdr(ledger.headerXdr, 'base64');
  same('ledger', header.ledgerSeq, transaction.ledger);
  same('hash of the ledger header', sha256(header), ledger.hash);
  same('closing time', Date.parse(transaction.created_at) / 1000, Number(header.scpValue.closeTime));
  const results = xdr.TransactionResultSet.fromXdr(ledger.resultSetXdr, 'base64');
  same('hash of the ledger\'s results', sha256(results), hex(header.txSetResultHash));
  const mine = results.results.find((pair) => hex(pair.transactionHash) === expectedHash);
  if (!mine) throw new Error('the ledger\'s results do not hold this transaction');
  same('result', transaction.result_xdr, mine.result.toXdr('base64'));
  const { result: outer, feeCharged } = mine.result;
  const bumped = outer.type === 'txFeeBumpInnerSuccess' || outer.type === 'txFeeBumpInnerFailed' ? outer.innerResultPair : undefined;
  if (bumped) same('hash of the transaction inside the envelope', hex(bumped.transactionHash), hex(inner.hash()));
  const result = bumped ? bumped.result.result : outer;
  same('success', transaction.successful, result.type === 'txSuccess');
  same('fee', transaction.fee_charged, String(feeCharged));

  const operation = result.type === 'txSuccess' || result.type === 'txFailed' ? result.results[0] : undefined;
  const code = operation?.type === 'opInner' ? operation.tr.value : undefined;
  const checked: CheckedTransaction = {
    hash: expectedHash, ledger: transaction.ledger, closedAt: transaction.created_at, successful: transaction.successful,
    feeStroops: Number(feeCharged), resultCode: code?.type ?? result.type, payments: [], trustOnly: [], effects: record.effects._embedded.records,
  };
  if (code?.type === 'invokeHostFunctionSuccess') {
    const { operations, sorobanMeta } = meta(record);
    const events = operations.flatMap((o) => o.events);
    if (!sorobanMeta?.returnValue) throw new Error('the metadata holds no return value');
    same('hash of the call\'s events', sha256(new xdr.InvokeHostFunctionSuccessPreImage({ returnValue: sorobanMeta.returnValue, events })), hex(code.success));
    checked.payments = usdcTransfers(events);
  } else if (!transaction.successful && record.rpc.diagnosticEventsXdr?.length) {
    checked.failure = readHostFailure(record.rpc.diagnosticEventsXdr.map((event) => xdr.DiagnosticEvent.fromXdr(event, 'base64')));
  }

  if (transaction.successful) {
    for (const op of inner.operations) {
      if (op.type === 'payment' && op.asset.code === USDC.code && op.asset.issuer === USDC.issuer) checked.payments.push({ to: op.destination, amount: op.amount });
    }
  }
  const call = inner.operations[0];
  if (call?.type === 'invokeHostFunction') {
    const others = new Set<string | null>();
    for (const entry of call.auth ?? []) {
      try {
        // A registration token can hold only this one scope, and decoding it verifies the signature.
        const token = decodeRegistrationToken(encodeRegistrationToken(entry, TESTNET.networkPassphrase), TESTNET.networkPassphrase);
        if (token.usdcSac === USDC.sac) checked.trustOnly.push(token.recipient);
      } catch {
        // The manager's authorization, or a signature that a rejection flow broke on purpose.
        others.add(authEntryAddress(entry));
      }
    }
    checked.trustOnly = checked.trustOnly.filter((account) => !others.has(account));
  }
  return checked;
}

/** Horizon's record of who was credited must say what the ledger commits to. */
export function creditsMatchPayments({ effects, payments }: CheckedTransaction): boolean {
  const credited = effects.filter((e) => e.type === 'account_credited' && e.asset_code === USDC.code && e.asset_issuer === USDC.issuer);
  const line = (to: string, amount: string) => `${to} ${toStroops(amount)}`;
  return credited.map((e) => line(e.account, e.amount!)).sort().join() === payments.filter((p) => p.to.startsWith('G')).map((p) => line(p.to, p.amount)).sort().join();
}

export function readFrozen(hash: string): FrozenTransaction {
  const file = resolve(FROZEN_DIR, `${hash}.json`);
  if (!existsSync(file)) throw new Error('docs/ledger holds no record of it; npm run evidence:freeze adds it');
  return JSON.parse(readFileSync(file, 'utf8')) as FrozenTransaction;
}

export function frozenHashes(): string[] {
  return readdirSync(FROZEN_DIR).filter((name) => /^[0-9a-f]{64}\.json$/.test(name)).map((name) => name.slice(0, 64)).sort();
}
