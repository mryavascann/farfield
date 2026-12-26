/**
 * The panel's calls to Stellar TESTNET, built on the core clients. Browser-safe.
 * Secret keys come from the panel state and are only used to sign here.
 */
import { Keypair, xdr } from '@stellar/stellar-sdk';
import { answer, readAgain } from '../core/again';
import { attestationPayload, networkId, signAttestation } from '../core/attestation';
import { claimId as deriveClaimId } from '../core/claim';
import { trancheToScVal, type Claim, type Config, type Opening, type PreparedCall, type Stats } from '../core/disburser';
import { checkPayoutEffects, type PayoutCheck } from '../core/effects';
import { ACCOUNT_OPENING_STROOPS, TESTNET, fromStroops } from '../core/network';
import { contractFloat, disburserAt } from '../core/org-setup';
import {
  accountExists,
  rpcServer,
  classicUsdcPayment,
  horizonTransaction,
  operationResultCodes,
  transactionEffects,
  waitFor,
} from '../core/testnet';
import { decodeRegistrationToken } from '../core/token';
import { fromHex, toHex, type PendingWrite, type StoredKeys } from './model';
import { copy } from './strings';

export interface LiveKeys {
  admin: Keypair;
  sender: Keypair;
  officer: Keypair;
}

export function liveKeys(k: StoredKeys): LiveKeys {
  return { admin: Keypair.fromSecret(k.admin), sender: Keypair.fromSecret(k.sender), officer: Keypair.fromSecret(k.officer) };
}

export function freshKeys(): StoredKeys {
  return { admin: Keypair.random().secret(), sender: Keypair.random().secret(), officer: Keypair.random().secret() };
}

export function randomSalt(): string {
  const b = new Uint8Array(16);
  globalThis.crypto.getRandomValues(b);
  return toHex(b);
}

export function claimIdHex(programSalt: string, ref: string): string {
  return toHex(deriveClaimId(programSalt, ref));
}

/** The officer's signature over the contract's attestation payload; built and signed locally. */
export function officerAttestation(officer: Keypair, contractId: string, claimIdHexValue: string, recipient: string): string {
  const payload = attestationPayload({
    networkId: networkId(TESTNET.networkPassphrase),
    contractId,
    claimId: fromHex(claimIdHexValue),
    recipient,
  });
  return toHex(signAttestation(officer, payload));
}

export interface Counters {
  stats: Stats;
  xlm: bigint;
  usdc: bigint;
  config: Config;
}

export async function readCounters(contractId: string): Promise<Counters> {
  const d = disburserAt(contractId);
  const [stats, float, config] = await Promise.all([d.stats(), contractFloat(contractId), d.config()]);
  return { stats, xlm: float.xlm, usdc: float.usdc, config };
}

export interface LedgerReference {
  ledger: number;
  unixSeconds: number;
}

export async function latestLedgerReference(): Promise<LedgerReference> {
  const res = await answer(fetch(TESTNET.horizonUrl + '/'));
  if (!res.ok) throw new Error(`Horizon ${res.status}`);
  const body = (await answer(res.json())) as { history_latest_ledger?: number; history_latest_ledger_closed_at?: string };
  const ledger = body.history_latest_ledger;
  const closed = Date.parse(body.history_latest_ledger_closed_at ?? '');
  if (!Number.isSafeInteger(ledger) || Number.isNaN(closed)) throw new Error('Horizon gave no latest ledger');
  return { ledger: ledger!, unixSeconds: Math.floor(closed / 1000) };
}

export interface OpeningItem {
  recipient: string;
  token: string;
  claimId: string;
  attestation: string;
  amount: bigint;
  previous?: { recipient: string; tranche: number };
}

export interface BoundItem {
  claimId: string;
  recipient: string;
  tranche: number;
}

/** The next payment to somebody whose account is open. `tranche` is the last one they had. */
export interface TrancheItem extends BoundItem {
  amount: bigint;
}

export type WriteRequest =
  | { kind: 'opening'; items: readonly OpeningItem[] }
  | { kind: 'tranche'; items: readonly TrancheItem[] }
  | { kind: 'unbind'; target: BoundItem };

async function checkBinding(contractId: string, target: BoundItem): Promise<void> {
  const claim = await readClaim(contractId, target.claimId);
  if (claim?.bound && claim.recipient !== target.recipient) throw new Error(copy.differentRecipient);
  if (!claim?.bound || claim.tranchesPaid !== target.tranche) throw new Error(copy.staleClaim);
}

async function checkOpening(contractId: string, it: OpeningItem): Promise<Claim | null> {
  const claim = await readClaim(contractId, it.claimId);
  if (claim?.bound) throw new Error(claim.recipient !== it.recipient ? copy.differentRecipient : copy.staleClaim);
  if (it.previous && (claim?.recipient !== it.previous.recipient || claim.tranchesPaid !== it.previous.tranche)) {
    throw new Error(copy.staleClaim);
  }
  return claim;
}

async function prepareOpenings(contractId: string, keys: LiveKeys, items: readonly OpeningItem[]) {
  const before = await Promise.all(items.map((it) => checkOpening(contractId, it)));
  const expected = items.map((it, i) => ({
    claimId: it.claimId, recipient: it.recipient, tranche: (before[i]?.tranchesPaid ?? 0) + 1, amount: fromStroops(it.amount),
  }));
  const openings: Opening[] = items.map((it) => ({
    claimId: fromHex(it.claimId),
    recipient: it.recipient,
    officer: keys.officer.rawPublicKey(),
    attestation: fromHex(it.attestation),
    amount: it.amount,
  }));
  const auth = items.map((it) => decodeRegistrationToken(it.token, TESTNET.networkPassphrase).entry);
  const prepared = await disburserAt(contractId).prepareOpenAndPay(openings, auth, keys);
  const recheck = () => Promise.all(items.map(async (it, i) => {
    const after = await checkOpening(contractId, it);
    if (after?.recipient !== before[i]?.recipient || after?.tranchesPaid !== before[i]?.tranchesPaid) {
      throw new Error(copy.staleClaim);
    }
  }));
  return { prepared, items: expected, recheck };
}

/** Horizon's effects of one opening transaction, checked for each recipient. */
export async function verifyOpenings(hash: string, items: ReadonlyArray<{ recipient: string; amount: bigint }>): Promise<Map<string, PayoutCheck>> {
  const opening = fromStroops(ACCOUNT_OPENING_STROOPS);
  const all = (e: Awaited<ReturnType<typeof transactionEffects>>) => items.every((it) => checkPayoutEffects(e, it.recipient, fromStroops(it.amount)).ok);
  const effects = await waitFor(() => transactionEffects(hash), all, 45_000);
  return new Map(items.map((it) => [it.recipient, checkPayoutEffects(effects, it.recipient, fromStroops(it.amount), opening)]));
}

export async function readClaim(contractId: string, claimIdHexValue: string): Promise<Claim | null> {
  return disburserAt(contractId).claim(fromHex(claimIdHexValue));
}

async function prepareBound(contractId: string, keys: LiveKeys, request: Exclude<WriteRequest, { kind: 'opening' }>) {
  const targets: readonly BoundItem[] = request.kind === 'unbind' ? [request.target] : request.items;
  const recheck = () => Promise.all(targets.map((target) => checkBinding(contractId, target)));
  await recheck();
  const d = disburserAt(contractId);
  if (request.kind === 'unbind') {
    const { target } = request;
    const prepared = await d.prepareAdminCall('unbind', [xdr.ScVal.scvBytes(fromHex(target.claimId))], keys);
    return { prepared, items: [{ ...target, amount: '0' }], recheck };
  }
  const next = request.items.map((it) => ({ ...it, tranche: it.tranche + 1 }));
  const args = [xdr.ScVal.scvVec(next.map((it) => trancheToScVal({ claimId: fromHex(it.claimId), tranche: it.tranche, amount: it.amount })))];
  const prepared = await d.prepareAdminCall('pay_tranche', args, keys);
  return { prepared, items: next.map((it) => ({ ...it, amount: fromStroops(it.amount) })), recheck };
}

export async function prepareWrite(contractId: string, keys: LiveKeys, request: WriteRequest) {
  const { prepared, items, recheck } = request.kind === 'opening'
    ? await prepareOpenings(contractId, keys, request.items)
    : await prepareBound(contractId, keys, request);
  const { maxTime } = prepared;
  const beforeLedger = (await readAgain(() => rpcServer.getLatestLedger())).sequence;
  if (!Number.isSafeInteger(maxTime) || maxTime < 1 || !Number.isSafeInteger(beforeLedger) || beforeLedger < 1) {
    throw new Error(copy.invalidWindow);
  }
  // The contract does not take an expected recipient for pay_tranche / unbind.
  // Check again after both simulations, as close to submission as possible.
  await recheck();
  const pending: PendingWrite = { kind: request.kind, items, hash: toHex(prepared.tx.hash()), beforeLedger, maxTime };
  return { prepared, pending };
}

export async function submitWrite(contractId: string, prepared: PreparedCall) {
  return disburserAt(contractId).submit(prepared);
}

/** Horizon shows the money of one payment with everybody it was for. */
export async function verifyCredits(hash: string, items: ReadonlyArray<{ recipient: string; amount: bigint }>): Promise<boolean> {
  const all = (e: Awaited<ReturnType<typeof transactionEffects>>) => items.every((it) =>
    e.some((x) => x.type === 'account_credited' && x.account === it.recipient && x.amount === fromStroops(it.amount)));
  return all(await waitFor(() => transactionEffects(hash), all, 45_000));
}

export interface TodaysPath {
  hash: string;
  resultCode: string;
  /** Horizon shows the transaction on the ledger with successful = false. */
  ledgerFailed: boolean;
  verified: boolean;
}

/** A plain classic USDC payment from the admin to the unopened address. */
export async function todaysPath(keys: LiveKeys, recipient: string, amount: string): Promise<TodaysPath> {
  if (await accountExists(recipient)) throw new Error(copy.alreadyOpen);
  const sent = await classicUsdcPayment(keys.admin, recipient, amount);
  if (sent.submitStatus === 'success') return { hash: sent.hash, resultCode: 'success', ledgerFailed: false, verified: true };
  const submitted = sent.resultCodes?.operations?.[0] ?? sent.resultCodes?.transaction ?? 'failed';
  try {
    const htx = await waitFor(() => horizonTransaction(sent.hash), (t) => t.hash === sent.hash, 30_000);
    if (htx.hash !== sent.hash) throw new Error('Transaction hash mismatch');
    if (htx.successful) return { hash: sent.hash, resultCode: 'success', ledgerFailed: false, verified: true };
    const codes = operationResultCodes(htx.result_xdr);
    return { hash: sent.hash, resultCode: codes[0] ?? submitted, ledgerFailed: htx.successful === false, verified: codes.length === 1 };
  } catch {
    return { hash: sent.hash, resultCode: submitted, ledgerFailed: false, verified: false };
  }
}
