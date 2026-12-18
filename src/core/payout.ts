/**
 * Organization side: one Soroban transaction that opens the recipient's account,
 * adds the USDC trustline (using the recipient's pre-signed `trust` entry) and pays.
 *
 * Simulation is two-step, because the recipient's authorization is required in a
 * nested call (`USDC_SAC.trust`), not at the root:
 *   1. `record_allow_nonroot` to obtain the admin's authorization entry;
 *   2. add the recipient's signed entry and re-simulate in `enforce` mode.
 * The `sender` pays fees and signs the envelope; the admin signs only its auth entry.
 */
import {
  Account,
  Address,
  Keypair,
  Operation,
  TransactionBuilder,
  authorizeEntry,
  nativeToScVal,
  rpc,
  type Transaction,
  type xdr,
} from '@stellar/stellar-sdk';
import { submitAndWait, type SubmitResult } from './testnet';

export interface PayoutParams {
  server: rpc.Server;
  networkPassphrase: string;
  /** Organization contract (exposes `odeme(alici, tutar)` in the M0 contract). */
  contractId: string;
  /** Contract function name. */
  fn?: string;
  /** Account that submits and pays the fees. */
  sender: Keypair;
  /** Organization admin; signs only its authorization entry. */
  admin: Keypair;
  recipient: string;
  amountStroops: bigint;
  /** The recipient's offline-signed `USDC_SAC.trust(recipient)` entry. */
  recipientAuth: xdr.SorobanAuthorizationEntry;
  /** Admin auth lifetime in ledgers after the current one. */
  adminAuthLedgers?: number;
  /** Extra inclusion fee in stroops on top of the minimum resource fee. */
  inclusionFee?: bigint;
}

export interface PayoutResult extends SubmitResult {
  resources: {
    instructions: number;
    readEntries: number;
    writeEntries: number;
    resourceFee: string;
  };
  envelopeBytes: number;
}

export class SimulationError extends Error {}

function credentialAddress(entry: xdr.SorobanAuthorizationEntry): string | null {
  const c = entry.credentials;
  switch (c.type) {
    case 'sorobanCredentialsAddress':
      return Address.fromScAddress(c.address.address).toString();
    case 'sorobanCredentialsAddressV2':
      return Address.fromScAddress(c.addressV2.address).toString();
    case 'sorobanCredentialsAddressWithDelegates':
      return Address.fromScAddress(c.addressWithDelegates.addressCredentials.address).toString();
    default:
      return null;
  }
}

/** Pick the authorization entry recorded for `address` from a simulation. */
export function findEntryFor(entries: readonly xdr.SorobanAuthorizationEntry[], address: string) {
  return entries.find((e) => credentialAddress(e) === address);
}

export async function buildAndSubmitPayout(p: PayoutParams): Promise<PayoutResult> {
  const fn = p.fn ?? 'odeme';
  const args = [Address.fromString(p.recipient).toScVal(), nativeToScVal(p.amountStroops, { type: 'i128' })];
  const loaded = await p.server.getAccount(p.sender.publicKey());
  const baseSeq = loaded.sequenceNumber();

  // TransactionBuilder bumps the account sequence on build(), so every build starts from a fresh copy.
  const build = (auth: xdr.SorobanAuthorizationEntry[], data?: xdr.SorobanTransactionData, fee = '100'): Transaction => {
    const b = new TransactionBuilder(new Account(loaded.accountId(), baseSeq), { fee, networkPassphrase: p.networkPassphrase })
      .setTimeout(120)
      .addOperation(Operation.invokeContractFunction({ contract: p.contractId, function: fn, args, auth }));
    if (data) b.setSorobanData(data);
    return b.build();
  };

  // 1) Record the admin's authorization (recipient auth is non-root, so allow non-root).
  const recordTx = build([]);
  const recorded = await p.server.simulateTransaction(recordTx, undefined, 'record_allow_nonroot');
  if (rpc.Api.isSimulationError(recorded)) throw new SimulationError(`record simulation: ${recorded.error}`);
  const adminUnsigned = findEntryFor(recorded.result?.auth ?? [], p.admin.publicKey());
  if (!adminUnsigned) throw new SimulationError('simulation recorded no admin authorization entry');

  const ledger = (await p.server.getLatestLedger()).sequence;
  const adminSigned = await authorizeEntry(
    adminUnsigned,
    p.admin,
    ledger + (p.adminAuthLedgers ?? 100),
    p.networkPassphrase,
  );

  // 2) Add the recipient's offline entry exactly as signed; enforce-mode simulation.
  const auth = [adminSigned, p.recipientAuth];
  const enforceTx = build(auth);
  const enforced = await p.server.simulateTransaction(enforceTx, undefined, 'enforce');
  if (!rpc.Api.isSimulationSuccess(enforced)) {
    const msg = rpc.Api.isSimulationError(enforced) ? enforced.error : 'restore required';
    throw new SimulationError(`enforce simulation: ${msg}`);
  }

  const data = enforced.transactionData.build();
  const fee = (BigInt(enforced.minResourceFee) + (p.inclusionFee ?? 100_000n)).toString();
  const tx = build(auth, data, fee);
  tx.sign(p.sender);
  const res = await submitAndWait(tx);
  const r = data.resources;
  return {
    ...res,
    resources: {
      instructions: r.instructions,
      readEntries: r.footprint.readOnly.length,
      writeEntries: r.footprint.readWrite.length,
      resourceFee: String(data.resourceFee),
    },
    envelopeBytes: tx.toEnvelope().toXdr().length,
  };
}
