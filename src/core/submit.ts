/**
 * Send a signed transaction through Soroban RPC and wait for its final status.
 * Browser-safe: uses only the SDK's RPC client (fetch-based) and timers.
 */
import { rpc, type FeeBumpTransaction, type Transaction, type xdr } from '@stellar/stellar-sdk';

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

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function submitAndWait(
  server: rpc.Server,
  tx: Transaction | FeeBumpTransaction,
  timeoutMs = 90_000,
): Promise<SubmitResult> {
  const sent = await server.sendTransaction(tx);
  if (sent.status === 'ERROR' || sent.status === 'DUPLICATE' || sent.status === 'TRY_AGAIN_LATER') {
    throw new TxFailedError(`send ${sent.status}`, sent.hash, sent.errorResult?.toXdr('base64'));
  }
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    await sleep(1500);
    const got = await server.getTransaction(sent.hash);
    if (got.status === rpc.Api.GetTransactionStatus.NOT_FOUND) continue;
    if (got.status === rpc.Api.GetTransactionStatus.SUCCESS) {
      return {
        hash: sent.hash,
        ledger: got.ledger,
        feeCharged: String(got.resultXdr.feeCharged),
        ...(got.returnValue ? { returnValue: got.returnValue } : {}),
        contractEvents: (got.events?.contractEventsXdr ?? []).flat(),
      };
    }
    throw new TxFailedError(`transaction ${got.status}`, sent.hash, got.resultXdr?.toXdr('base64'));
  }
  throw new TxFailedError('timed out waiting for transaction', sent.hash);
}
