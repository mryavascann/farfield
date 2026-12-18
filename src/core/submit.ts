/**
 * Send a signed transaction through Soroban RPC and wait for its final status.
 * Browser-safe: uses only the SDK's RPC client (fetch-based) and timers.
 */
import { rpc, type FeeBumpTransaction, type Transaction, type xdr } from '@stellar/stellar-sdk';
import { bytesToHex } from '@noble/hashes/utils.js';

export interface SubmitResult {
  hash: string;
  ledger: number;
  feeCharged: string;
  returnValue?: xdr.ScVal;
  /** Contract events of the transaction, flattened over its operations. */
  contractEvents: xdr.ContractEvent[];
}

export class TxFailedError extends Error {
  constructor(
    message: string,
    readonly hash: string,
    readonly detail?: string,
  ) {
    super(message);
    this.name = 'TxFailedError';
  }
}

export class TxUnknownError extends Error {
  constructor(readonly hash: string, cause?: unknown) {
    super('Transaction outcome unknown', { cause });
    this.name = 'TxUnknownError';
  }
}

export interface TransactionWindow {
  hash: string;
  beforeLedger: number;
  maxTime: number;
}

/** NOT_FOUND alone is inconclusive, including when the RPC history has rolled off. */
export async function transactionOutcome(server: rpc.Server, window: TransactionWindow) {
  const got = await server.getTransaction(window.hash);
  if (got.txHash !== window.hash) return 'unknown';
  if (got.status === rpc.Api.GetTransactionStatus.SUCCESS) return 'success';
  if (got.status === rpc.Api.GetTransactionStatus.FAILED) return 'failed';
  if (got.status === rpc.Api.GetTransactionStatus.NOT_FOUND && window.maxTime > 0 &&
      got.oldestLedger > 0 && got.oldestLedger <= window.beforeLedger && got.latestLedger > window.beforeLedger &&
      Number(got.latestLedgerCloseTime) > window.maxTime) return 'expired';
  return 'unknown';
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function submitAndWait(
  server: rpc.Server,
  tx: Transaction | FeeBumpTransaction,
  timeoutMs = 90_000,
): Promise<SubmitResult> {
  const hash = bytesToHex(tx.hash());
  try {
    const sent = await server.sendTransaction(tx);
    if (sent.hash !== hash) throw new TxUnknownError(hash);
    if (sent.status === 'ERROR') throw new TxFailedError('send ERROR', hash, sent.errorResult?.toXdr('base64'));
    // DUPLICATE and TRY_AGAIN_LATER can refer to a transaction already in flight.
    return await waitForResult(server, hash, timeoutMs);
  } catch (e) {
    if (e instanceof TxFailedError || e instanceof TxUnknownError) throw e;
    throw new TxUnknownError(hash, e);
  }
}

async function waitForResult(server: rpc.Server, hash: string, timeoutMs: number): Promise<SubmitResult> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    await sleep(1500);
    const got = await server.getTransaction(hash);
    if (got.txHash !== hash) throw new TxUnknownError(hash);
    if (got.status === rpc.Api.GetTransactionStatus.NOT_FOUND) continue;
    if (got.status === rpc.Api.GetTransactionStatus.SUCCESS) {
      return {
        hash,
        ledger: got.ledger,
        feeCharged: String(got.resultXdr.feeCharged),
        ...(got.returnValue ? { returnValue: got.returnValue } : {}),
        contractEvents: (got.events?.contractEventsXdr ?? []).flat(),
      };
    }
    if (got.status === rpc.Api.GetTransactionStatus.FAILED) {
      throw new TxFailedError(`transaction ${got.status}`, hash, got.resultXdr?.toXdr('base64'));
    }
  }
  throw new TxUnknownError(hash);
}
