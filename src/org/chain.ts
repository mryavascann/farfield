/**
 * The panel's calls to Stellar TESTNET, built on the core clients. Browser-safe.
 * Secret keys come from the panel state and are only used to sign here.
 */
import { Keypair } from '@stellar/stellar-sdk';
import { attestationPayload, networkId, signAttestation } from '../core/attestation';
import { claimId as deriveClaimId } from '../core/claim';
import type { Claim, Config, Opening, Stats } from '../core/disburser';
import { checkPayoutEffects, type PayoutCheck } from '../core/effects';
import { ACCOUNT_OPENING_STROOPS, TESTNET, fromStroops } from '../core/network';
import { contractFloat, disburserAt } from '../core/org-setup';
import {
  classicUsdcPayment,
  horizonTransaction,
  operationResultCodes,
  transactionEffects,
  waitFor,
} from '../core/testnet';
import { decodeRegistrationToken } from '../core/token';
import { fromHex, toHex, type StoredKeys } from './model';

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
  const res = await fetch(TESTNET.horizonUrl + '/');
  if (!res.ok) throw new Error(`Horizon ${res.status}`);
  const body = (await res.json()) as { history_latest_ledger?: number; history_latest_ledger_closed_at?: string };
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
}

/** One `open_and_pay` for up to the measured batch size. The sender pays; the admin signs only its entry. */
export async function sendOpenings(contractId: string, keys: LiveKeys, items: readonly OpeningItem[]): Promise<string> {
  const openings: Opening[] = items.map((it) => ({
    claimId: fromHex(it.claimId),
    recipient: it.recipient,
    officer: keys.officer.rawPublicKey(),
    attestation: fromHex(it.attestation),
    amount: it.amount,
  }));
  const auth = items.map((it) => decodeRegistrationToken(it.token, TESTNET.networkPassphrase).entry);
  const res = await disburserAt(contractId).openAndPay(openings, auth, { admin: keys.admin, sender: keys.sender });
  return res.hash;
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

export async function payNextTranche(contractId: string, keys: LiveKeys, claimIdHexValue: string, amount: bigint): Promise<{ hash: string; tranche: number }> {
  const d = disburserAt(contractId);
  const claim = await d.claim(fromHex(claimIdHexValue));
  const tranche = (claim?.tranchesPaid ?? 0) + 1;
  const res = await d.payTranche([{ claimId: fromHex(claimIdHexValue), tranche, amount }], { admin: keys.admin, sender: keys.sender });
  return { hash: res.hash, tranche };
}

export async function verifyCredit(hash: string, recipient: string, amount: bigint): Promise<boolean> {
  const want = fromStroops(amount);
  const effects = await waitFor(
    () => transactionEffects(hash),
    (e) => e.some((x) => x.type === 'account_credited' && x.account === recipient && x.amount === want),
    45_000,
  );
  return effects.some((x) => x.type === 'account_credited' && x.account === recipient && x.amount === want);
}

export async function unbindClaim(contractId: string, keys: LiveKeys, claimIdHexValue: string): Promise<string> {
  const res = await disburserAt(contractId).unbind(fromHex(claimIdHexValue), { admin: keys.admin, sender: keys.sender });
  return res.hash;
}

export interface TodaysPath {
  hash: string;
  resultCode: string;
  /** Horizon shows the transaction on the ledger with successful = false. */
  ledgerFailed: boolean;
}

/** A plain classic USDC payment from the admin to the unopened address. */
export async function todaysPath(keys: LiveKeys, recipient: string, amount: string): Promise<TodaysPath> {
  const sent = await classicUsdcPayment(keys.admin, recipient, amount);
  if (sent.submitStatus === 'success') return { hash: sent.hash, resultCode: 'success', ledgerFailed: false };
  const submitted = sent.resultCodes?.operations?.[0] ?? sent.resultCodes?.transaction ?? 'failed';
  try {
    const htx = await waitFor(() => horizonTransaction(sent.hash), (t) => !!t.hash, 30_000);
    const codes = operationResultCodes(htx.result_xdr);
    return { hash: sent.hash, resultCode: codes[0] ?? submitted, ledgerFailed: htx.successful === false };
  } catch {
    return { hash: sent.hash, resultCode: submitted, ledgerFailed: false };
  }
}
