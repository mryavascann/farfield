/**
 * The classic alternative to CAP-73: one transaction (createAccount + changeTrust + payment)
 * that the recipient signs offline. The recipient's signature covers the hash of the whole
 * transaction, so the amount, the source account and the sequence number are settled then.
 * Testnet only.
 */
import {
  Account,
  Keypair,
  Operation,
  TransactionBuilder,
  type Transaction,
  type rpc,
  type xdr,
} from '@stellar/stellar-sdk';
import { ACCOUNT_OPENING_STROOPS, TESTNET, fromStroops } from '../../src/core/network';
import { sleep, usdcAsset } from '../../src/core/testnet';
import { withNetworkLocked } from './offline';

export interface ClassicDraft {
  /** The organization's account: it pays the fee, the opening XLM and the USDC. */
  source: string;
  /** Its sequence number when the draft is made. */
  sequence: string;
  amount: string;
}

/** The unsigned transaction. No time bounds, so the signature does not expire with time. */
export function classicOpening(draft: ClassicDraft, recipient: string): Transaction {
  return new TransactionBuilder(new Account(draft.source, draft.sequence), { fee: '100', networkPassphrase: TESTNET.networkPassphrase })
    .addOperation(Operation.createAccount({ destination: recipient, startingBalance: fromStroops(ACCOUNT_OPENING_STROOPS) }))
    .addOperation(Operation.changeTrust({ asset: usdcAsset(), source: recipient }))
    .addOperation(Operation.payment({ destination: recipient, asset: usdcAsset(), amount: draft.amount }))
    .setTimeout(0)
    .build();
}

export interface ClassicSignature {
  recipient: string;
  signature: xdr.DecoratedSignature;
  blockedNetworkCalls: number;
}

/** The phone: a new key signs the hash of the complete transaction, with the network locked. */
export async function signClassicOffline(draft: ClassicDraft): Promise<ClassicSignature> {
  const { value, blockedCalls } = await withNetworkLocked(() => {
    const recipient = Keypair.random();
    return { recipient: recipient.publicKey(), signature: recipient.signDecorated(classicOpening(draft, recipient.publicKey()).hash()) };
  });
  return { ...value, blockedNetworkCalls: blockedCalls };
}

/** The organization: rebuild the transaction, attach the recipient's signature and add its own. */
export function completeClassic(draft: ClassicDraft, signed: ClassicSignature, source: Keypair): Transaction {
  const tx = classicOpening(draft, signed.recipient);
  tx.signatures.push(signed.signature);
  tx.sign(source);
  return tx;
}

/** `txBadSeq` -> `tx_bad_seq`, `opBadAuth` -> `op_bad_auth` (Horizon naming). */
const codeName = (name: string) => name.replace(/([a-z0-9])([A-Z])/g, '$1_$2').toLowerCase();

/** Transaction and operation codes of a result, without the operations that were not refused. */
export function refusalCodes(result: xdr.TransactionResult): string[] {
  const r = result.result;
  const operations = r.type === 'txFailed' ? r.results.filter((op) => op.type !== 'opInner').map((op) => codeName(op.type)) : [];
  return [codeName(r.type), ...operations];
}

/**
 * Hand a transaction to the network once. `refused` holds the codes when the network turns it
 * down at submission: such a transaction never enters a ledger and has no explorer page.
 */
export async function offerTransaction(
  server: Pick<rpc.Server, 'sendTransaction'>,
  tx: Transaction,
  retryMs = 3000,
): Promise<{ hash: string; refused?: string[] }> {
  for (let attempt = 0; attempt < 10; attempt++) {
    const sent = await server.sendTransaction(tx);
    if (sent.status === 'ERROR') {
      if (!sent.errorResult) throw new Error('the network refused the transaction without a result code');
      return { hash: sent.hash, refused: refusalCodes(sent.errorResult) };
    }
    if (sent.status !== 'TRY_AGAIN_LATER') return { hash: sent.hash };
    await sleep(retryMs);
  }
  throw new Error('the network kept answering TRY_AGAIN_LATER');
}
