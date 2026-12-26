/**
 * Organisation panel state and rules. Pure: no DOM, no network, no clock (callers pass `now`).
 * The state is what the panel keeps in localStorage under `farfield-org/v1`.
 */
import { StrKey } from '@stellar/stellar-sdk/base';
import { sha256 } from '@noble/hashes/sha2.js';
import type { TransactionWindow } from '../core/submit';
import { addressCode } from '../core/address-code';
import { hasControlCharacters } from '../core/claim';
import { MAX_SIGNATURE_LEDGERS, TESTNET, USDC, fromStroops, toStroops } from '../core/network';
import { SETUP_STEPS, type SetupStepId } from '../core/org-setup';
import { decodeRegistrationToken, TokenError, type DecodedRegistrationToken } from '../core/token';

export const STORAGE_KEY = 'farfield-org/v1';
export const DEFAULT_AMOUNT = '37.42';
/** Beneficiary references are short labels such as `HH-0042`. */
export const MAX_REF_LENGTH = 64;
const SECONDS_PER_LEDGER = 5;

export type RegistrationSource = 'kiosk' | 'paste' | 'scan' | 'tab';
export type RegistrationStatus = 'received' | 'attested' | 'paid' | 'unbound';

export interface PaymentRecord {
  kind: 'opening' | 'tranche';
  hash: string;
  /** 7-decimal USDC amount. */
  amount: string;
  tranche: number;
  at: string;
}

export interface Comparison {
  classicHash: string;
  resultCode: string;
  ledgerFailed: boolean;
  verified?: boolean;
}

export function confirmedMissing(c?: Comparison): boolean {
  return c?.verified === true && c.ledgerFailed && c.resultCode === 'op_no_destination';
}

export interface PendingWrite extends TransactionWindow {
  kind: 'opening' | 'tranche' | 'unbind';
  items: { recipient: string; claimId: string; tranche: number; amount: string }[];
}

export interface Registration {
  token: string;
  recipient: string;
  addressCode: string;
  validUntilLedger: number;
  receivedAt: string;
  source: RegistrationSource;
  status: RegistrationStatus;
  /** Beneficiary reference typed by the officer (stays in this browser). */
  ref?: string;
  /** sha256(programSalt, ref), hex: the only part of the reference that goes on chain. */
  claimId?: string;
  /** Officer's Ed25519 signature over the contract's attestation payload, hex. */
  attestation?: string;
  attestedAt?: string;
  payments: PaymentRecord[];
  comparison?: Comparison;
}

export interface StoredKeys {
  admin: string;
  sender: string;
  officer: string;
}

export interface SetupProgress {
  done: SetupStepId[];
  txs: Record<string, string>;
  contractId?: string;
  error?: { step: SetupStepId; message: string };
}

export interface OrgState {
  version: 1;
  network: 'testnet';
  createdAt: string;
  /** TESTNET secret keys made in this browser. */
  keys: StoredKeys;
  programSalt: string;
  setup: SetupProgress;
  registrations: Registration[];
  defaultAmount: string;
  pending?: PendingWrite;
  retiredTokens?: string[];
}

export function newOrgState(keys: StoredKeys, programSalt: string, now: string): OrgState {
  return {
    version: 1,
    network: 'testnet',
    createdAt: now,
    keys,
    programSalt,
    setup: { done: [], txs: {} },
    registrations: [],
    defaultAmount: DEFAULT_AMOUNT,
  };
}

export function setupComplete(state: OrgState | null): boolean {
  return !!state && SETUP_STEPS.every((s) => state.setup.done.includes(s)) && !!state.setup.contractId;
}

export type Step = 'register' | 'approve' | 'pay';

/** The step that has work in it: someone to look at, then someone to pay, else the next person to register. */
export function openStep(state: OrgState | null): Step {
  const any = (status: RegistrationStatus) => !!state?.registrations.some((r) => r.status === status);
  return any('received') ? 'approve' : any('attested') || any('paid') ? 'pay' : 'register';
}

// ---------------------------------------------------------------- persistence

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const isString = (v: unknown): v is string => typeof v === 'string';
const STATUSES: readonly RegistrationStatus[] = ['received', 'attested', 'paid', 'unbound'];
const SOURCES: readonly RegistrationSource[] = ['kiosk', 'paste', 'scan', 'tab'];

function readPayment(v: unknown): PaymentRecord | null {
  if (!isObject(v)) return null;
  if ((v.kind !== 'opening' && v.kind !== 'tranche') || !isString(v.hash) || !isString(v.amount) || !isString(v.at)) return null;
  if (!Number.isSafeInteger(v.tranche) || Number(v.tranche) < 1 || !parseAmount(v.amount).ok || !/^[a-f0-9]{64}$/.test(v.hash)) return null;
  return { kind: v.kind, hash: v.hash, amount: v.amount, tranche: v.tranche as number, at: v.at };
}

function readRegistration(v: unknown): Registration | null {
  if (!isObject(v)) return null;
  if (!isString(v.token) || !isString(v.recipient) || !StrKey.isValidEd25519PublicKey(v.recipient)) return null;
  if (!isString(v.addressCode) || !Number.isInteger(v.validUntilLedger) || !isString(v.receivedAt)) return null;
  if (!STATUSES.includes(v.status as RegistrationStatus) || !SOURCES.includes(v.source as RegistrationSource)) return null;
  const checked = checkToken(v.token, { networkPassphrase: TESTNET.networkPassphrase, usdcSac: USDC.sac });
  if ('problem' in checked || checked.decoded.recipient !== v.recipient || checked.decoded.validUntilLedger !== v.validUntilLedger ||
      v.addressCode !== addressCode(v.recipient) || !Array.isArray(v.payments)) return null;
  const payments: PaymentRecord[] = [];
  for (const raw of v.payments) {
    const payment = readPayment(raw);
    if (!payment) return null;
    payments.push(payment);
  }
  const r: Registration = {
    token: v.token,
    recipient: v.recipient,
    addressCode: v.addressCode,
    validUntilLedger: v.validUntilLedger as number,
    receivedAt: v.receivedAt,
    source: v.source as RegistrationSource,
    status: v.status as RegistrationStatus,
    payments,
  };
  if (isString(v.ref)) r.ref = v.ref;
  if (isString(v.claimId) && /^[0-9a-f]{64}$/.test(v.claimId)) r.claimId = v.claimId;
  if (isString(v.attestation) && /^[0-9a-f]{128}$/.test(v.attestation)) r.attestation = v.attestation;
  if (isString(v.attestedAt)) r.attestedAt = v.attestedAt;
  if (v.comparison !== undefined) {
    const c = v.comparison;
    if (!isObject(c) || !isString(c.classicHash) || !isString(c.resultCode) || typeof c.ledgerFailed !== 'boolean') return null;
    r.comparison = { classicHash: c.classicHash, resultCode: c.resultCode, ledgerFailed: c.ledgerFailed, verified: c.verified === true };
  }
  if (r.status !== 'received' && (!r.claimId || !r.attestation || !r.ref)) return null;
  if ((r.status === 'paid' || r.status === 'unbound') !== (payments.length > 0)) return null;
  return r;
}

function validPending(v: unknown, rows: Registration[]): v is PendingWrite {
  if (!isObject(v) || !isString(v.hash) || !/^[a-f0-9]{64}$/.test(v.hash) ||
      !Number.isSafeInteger(v.beforeLedger) || Number(v.beforeLedger) <= 0 ||
      !Number.isSafeInteger(v.maxTime) || Number(v.maxTime) <= 0 ||
      (v.kind !== 'opening' && v.kind !== 'tranche' && v.kind !== 'unbind') ||
      !Array.isArray(v.items) || !v.items.length) return false;
  const claims = new Set<string>();
  for (const item of v.items) {
    if (!isObject(item) || !isString(item.claimId) || claims.has(item.claimId) ||
        !Number.isSafeInteger(item.tranche) || Number(item.tranche) < 1 ||
        !isString(item.amount) || (v.kind !== 'unbind' && !parseAmount(item.amount).ok)) return false;
    const row = rows.find((r) => r.recipient === item.recipient && r.claimId === item.claimId);
    if (row?.status !== (v.kind === 'opening' ? 'attested' : 'paid')) return false;
    if (v.kind !== 'opening' && Number(item.tranche) !== row.payments.at(-1)!.tranche + (v.kind === 'tranche' ? 1 : 0)) return false;
    claims.add(item.claimId);
  }
  return true;
}

/** Saved state, or null when there is none or it cannot be trusted. */
export function parseOrgState(text: string | null): OrgState | null {
  if (!text) return null;
  let v: unknown;
  try {
    v = JSON.parse(text);
  } catch {
    return null;
  }
  if (!isObject(v) || v.version !== 1 || v.network !== 'testnet' || !isString(v.createdAt) || !isString(v.programSalt)) return null;
  const k = v.keys;
  if (!isObject(k) || ![k.admin, k.sender, k.officer].every((s) => isString(s) && StrKey.isValidEd25519SecretSeed(s))) return null;
  const s = v.setup;
  if (!isObject(s) || !Array.isArray(s.done) || !isObject(s.txs)) return null;
  const done = s.done.filter((d): d is SetupStepId => SETUP_STEPS.includes(d as SetupStepId));
  const txs: Record<string, string> = {};
  for (const [name, hash] of Object.entries(s.txs)) if (isString(hash)) txs[name] = hash;
  const setup: SetupProgress = { done, txs };
  if (isString(s.contractId) && StrKey.isValidContract(s.contractId)) setup.contractId = s.contractId;
  if (isObject(s.error) && SETUP_STEPS.includes(s.error.step as SetupStepId) && isString(s.error.message)) {
    setup.error = { step: s.error.step as SetupStepId, message: s.error.message };
  }
  if (!v.programSalt || done.length !== s.done.length || Object.keys(txs).length !== Object.keys(s.txs).length ||
      (s.error !== undefined && !setup.error) || (s.contractId !== undefined && !setup.contractId) ||
      (done.includes('deploy') && !setup.contractId) || !Array.isArray(v.registrations) ||
      !isString(v.defaultAmount) || !parseAmount(v.defaultAmount).ok) return null;
  const registrations: Registration[] = [];
  const seen = new Set<string>();
  for (const raw of v.registrations) {
    const row = readRegistration(raw);
    if (!row || seen.has(row.recipient)) return null;
    registrations.push(row);
    seen.add(row.recipient);
  }
  if (v.pending !== undefined && (!setup.contractId || !SETUP_STEPS.every((step) => done.includes(step)) ||
      !validPending(v.pending, registrations))) return null;
  if (v.retiredTokens !== undefined && (!Array.isArray(v.retiredTokens) ||
      !v.retiredTokens.every((t) => isString(t) && /^[a-f0-9]{64}$/.test(t)))) return null;
  return {
    version: 1,
    network: 'testnet',
    createdAt: v.createdAt,
    keys: { admin: k.admin as string, sender: k.sender as string, officer: k.officer as string },
    programSalt: v.programSalt,
    setup,
    registrations,
    defaultAmount: v.defaultAmount,
    ...(v.pending ? { pending: v.pending } : {}),
    ...(v.retiredTokens ? { retiredTokens: v.retiredTokens } : {}),
  };
}

// ---------------------------------------------------------------- registrations

export type TokenProblem =
  | { kind: 'invalid'; code: string }
  | { kind: 'wrong-contract' }
  | { kind: 'expired'; validUntilLedger: number }
  | { kind: 'too-long' }
  | { kind: 'retired' | 'locked' }
  | { kind: 'duplicate'; registration: Registration };

export interface TokenCheck {
  networkPassphrase: string;
  usdcSac: string;
  /** Latest ledger known to the panel; tokens at or below it are refused. */
  currentLedger?: number;
}

/** What the network would refuse at this ledger: a signature that is over, or one for longer than it allows. */
export function validityProblem(validUntilLedger: number, ledger?: number): Extract<TokenProblem, { kind: 'expired' | 'too-long' }> | undefined {
  if (ledger === undefined) return undefined;
  if (validUntilLedger <= ledger) return { kind: 'expired', validUntilLedger };
  return validUntilLedger > ledger + MAX_SIGNATURE_LEDGERS ? { kind: 'too-long' } : undefined;
}

export function checkToken(text: string, c: TokenCheck): { decoded: DecodedRegistrationToken } | { problem: TokenProblem } {
  let decoded: DecodedRegistrationToken;
  try {
    decoded = decodeRegistrationToken(text, c.networkPassphrase);
  } catch (e) {
    return { problem: { kind: 'invalid', code: e instanceof TokenError ? e.code : 'BAD_TOKEN' } };
  }
  if (decoded.usdcSac !== c.usdcSac) return { problem: { kind: 'wrong-contract' } };
  const problem = validityProblem(decoded.validUntilLedger, c.currentLedger);
  return problem ? { problem } : { decoded };
}

export interface AddResult {
  state: OrgState;
  registration?: Registration;
  problem?: TokenProblem;
  /** True when the state changed. */
  changed: boolean;
}

const tokenId = (token: string) => toHex(sha256(new TextEncoder().encode(token.toUpperCase())));

/** Keep a digest so polling the kiosk cannot undo a removal or a renewal. */
export function removeApproval(state: OrgState, recipient: string): OrgState {
  const r = findRegistration(state, recipient);
  if (!r || r.payments.length || !(r.status === 'received' || (r.status === 'attested' && !state.pending))) return state;
  return { ...state, registrations: state.registrations.filter((x) => x !== r),
    retiredTokens: [...(state.retiredTokens ?? []), tokenId(r.token)] };
}

export function addRegistration(state: OrgState, text: string, source: RegistrationSource, now: string, c: TokenCheck): AddResult {
  const checked = checkToken(text, c);
  if ('problem' in checked) return { state, problem: checked.problem, changed: false };
  const { decoded } = checked;
  const token = text.trim().toUpperCase();
  if (state.retiredTokens?.includes(tokenId(token))) return { state, problem: { kind: 'retired' }, changed: false };
  const existing = state.registrations.find((r) => r.recipient === decoded.recipient);
  if (existing) {
    if (existing.token.toUpperCase() === token) {
      return { state, registration: existing, problem: { kind: 'duplicate', registration: existing }, changed: false };
    }
    if (existing.payments.length || state.pending || !['received', 'attested'].includes(existing.status)) {
      return { state, problem: { kind: 'locked' }, changed: false };
    }
    const replaced: Registration = { recipient: existing.recipient, addressCode: existing.addressCode,
      token, validUntilLedger: decoded.validUntilLedger, receivedAt: now, source, status: 'received', payments: [] };
    // The same person renews: the officer finds the number again, and still has to attest it.
    if (existing.ref !== undefined) replaced.ref = existing.ref;
    const next = withRegistration(state, replaced);
    next.retiredTokens = [...(state.retiredTokens ?? []), tokenId(existing.token)];
    return { state: next, registration: replaced, changed: true };
  }
  const registration: Registration = {
    token,
    recipient: decoded.recipient,
    addressCode: addressCode(decoded.recipient),
    validUntilLedger: decoded.validUntilLedger,
    receivedAt: now,
    source,
    status: 'received',
    payments: [],
  };
  return { state: { ...state, registrations: [...state.registrations, registration] }, registration, changed: true };
}

export function withRegistration(state: OrgState, r: Registration): OrgState {
  return { ...state, registrations: state.registrations.map((x) => (x.recipient === r.recipient ? r : x)) };
}

export function findRegistration(state: OrgState, recipient: string): Registration | undefined {
  return state.registrations.find((r) => r.recipient === recipient);
}

export type RefProblem = 'empty' | 'too-long' | 'in-use' | 'control';

export function normalizeRef(ref: string): string {
  return ref.trim().replace(/\s+/g, ' ');
}

/**
 * What makes two spellings one number: not the case, the width, nor a mark that does not show. A space, a low
 * line and any dash divide a number alike, but where it is divided counts: 1-23 is not 12-3.
 */
const sameNumber = (ref: string): string =>
  ref.normalize('NFKC').replace(/\p{Cf}/gu, '').trim().replace(/[\s_\p{Pd}\u2212]+/gu, '-').toUpperCase();

/**
 * The number to approve. The contract counts instalments under the hash of the exact spelling, so a number
 * that was paid before keeps the spelling it was paid under.
 */
export function programmeRef(state: OrgState, ref: string): string {
  const n = normalizeRef(ref);
  const paid = state.registrations.filter((r) => r.ref !== undefined && r.payments.length > 0).map((r) => r.ref!);
  return paid.includes(n) ? n : paid.find((earlier) => sameNumber(earlier) === sameNumber(n)) ?? n;
}

/** A reference is taken while another registration holds it, in any spelling, and has not been unbound. */
export function checkRef(state: OrgState, ref: string, recipient: string): RefProblem | null {
  if (hasControlCharacters(ref)) return 'control';
  const n = normalizeRef(ref);
  if (n.length === 0) return 'empty';
  if (n.length > MAX_REF_LENGTH) return 'too-long';
  const holder = state.registrations.find((r) => r.recipient !== recipient && r.ref !== undefined && sameNumber(r.ref) === sameNumber(n) &&
    r.status !== 'unbound' && r.status !== 'received');
  return holder ? 'in-use' : null;
}

/**
 * The number in each new registration's field: what the officer typed, the person's own number after a
 * renewal, or the next unused example where the people are examples too.
 */
export function programmeNumbers(state: OrgState, typed: Readonly<Record<string, string>>, examples: boolean): Record<string, string> {
  const received = byStatus(state, 'received');
  const used = new Set([...state.registrations.map((r) => r.ref ?? ''), ...received.map((r) => typed[r.recipient] ?? '')].map(sameNumber));
  let last = 0;
  const example = (): string => {
    let ref: string;
    do ref = `HH-${String(++last).padStart(4, '0')}`; while (used.has(ref));
    return ref;
  };
  return Object.fromEntries(received.map((r) => [r.recipient, typed[r.recipient] ?? r.ref ?? (examples ? example() : '')]));
}

/** Unpaid, and nothing seen so far rules out a first payment that fails and a second that opens the account. */
export function canCompare(r: Registration, account?: string): boolean {
  return r.status === 'attested' && account !== 'open' && (!r.comparison || confirmedMissing(r.comparison));
}

export function attestRegistration(
  state: OrgState,
  recipient: string,
  a: { ref: string; claimId: string; attestation: string; now: string },
): OrgState {
  const r = findRegistration(state, recipient);
  if (!r || r.status !== 'received') throw new Error('only a new registration can be attested');
  const problem = checkRef(state, a.ref, recipient);
  if (problem) throw new Error(`programme number ${problem}`);
  return withRegistration(state, { ...r, status: 'attested', ref: programmeRef(state, a.ref), claimId: a.claimId, attestation: a.attestation, attestedAt: a.now });
}

export function recordPayment(state: OrgState, recipient: string, p: PaymentRecord): OrgState {
  const r = findRegistration(state, recipient);
  if (!r) return state;
  return withRegistration(state, { ...r, status: 'paid', payments: [...r.payments, p] });
}

export function recordUnbind(state: OrgState, recipient: string): OrgState {
  const r = findRegistration(state, recipient);
  if (!r || r.status !== 'paid') return state;
  return withRegistration(state, { ...r, status: 'unbound' });
}

/** Apply every item in a successful atomic transaction in the same storage write. */
export function settleWrite(state: OrgState, success: boolean, at: string): OrgState {
  const { pending, ...rest } = state;
  if (!pending) return state;
  let next: OrgState = rest;
  if (success) for (const item of pending.items) {
    next = pending.kind === 'unbind' ? recordUnbind(next, item.recipient) : recordPayment(next, item.recipient, {
      kind: pending.kind, hash: pending.hash, amount: item.amount, tranche: item.tranche, at,
    });
  }
  return next;
}

export function recordComparison(state: OrgState, recipient: string, c: Comparison): OrgState {
  const r = findRegistration(state, recipient);
  if (!r) return state;
  return withRegistration(state, { ...r, comparison: c });
}

export const byStatus = (state: OrgState, status: RegistrationStatus) => state.registrations.filter((r) => r.status === status);

// ---------------------------------------------------------------- amounts and batches

export type AmountProblem = 'format' | 'zero' | 'cap';

export function parseAmount(text: string): { ok: true; stroops: bigint } | { ok: false; problem: AmountProblem } {
  let stroops: bigint;
  try {
    stroops = toStroops(text.trim());
  } catch {
    return { ok: false, problem: 'format' };
  }
  if (stroops <= 0n) return { ok: false, problem: 'zero' };
  return { ok: true, stroops };
}

export interface Funds {
  /** Contract USDC and XLM balances, in stroops. */
  usdc: bigint;
  xlm: bigint;
  firstTrancheCap: bigint;
  openingXlm: bigint;
}

/** Less than one payment of the usual amount, or no XLM for another account: a smaller amount is no way on. */
export const spent = (funds: Funds): boolean => funds.usdc < toStroops(DEFAULT_AMOUNT) || openingCapacity(funds.xlm, funds.openingXlm) < 1;

export interface SelectionCheck {
  ok: boolean;
  /** Per recipient, the problem with its amount. */
  problems: Record<string, AmountProblem>;
  total: bigint;
  /** A problem with the selection as a whole. */
  overall?: 'empty' | 'usdc' | 'xlm';
}

/** What one press would pay, or undefined while an amount is missing or incomplete. */
export function paymentTotal(amounts: readonly string[]): string | undefined {
  let total = 0n;
  for (const text of amounts) {
    const parsed = parseAmount(text);
    if (!parsed.ok) return undefined;
    total += parsed.stroops;
  }
  return total > 0n ? displayUsdc(total) : undefined;
}

/** The newest payment and everyone in it. `together`: the transactions of one press count as one payment. */
export function latestPayment(state: OrgState, together: readonly string[] = []): { amount: bigint; codes: string[] } | undefined {
  const paid = byStatus(state, 'paid').flatMap((r) => r.payments.map((p) => ({ ...p, code: r.addressCode })));
  let last = paid[0];
  if (!last) return undefined;
  for (const p of paid) if (p.at > last.at) last = p;
  const { hash } = last;
  const same = paid.filter((p) => p.hash === hash || (together.includes(hash) && together.includes(p.hash)));
  return { amount: same.reduce((sum, p) => sum + toStroops(p.amount), 0n), codes: same.map((p) => p.code) };
}

/** Openings the contract's XLM still pays for. */
export function openingCapacity(xlm: bigint, openingXlm: bigint): number {
  if (openingXlm <= 0n || xlm <= 0n) return 0;
  return Number(xlm / openingXlm);
}

/**
 * Check every selected amount before anything is sent: a positive amount with at most 7
 * decimals, not above the first-tranche cap; then the total against the contract's USDC and
 * the number of openings against its XLM.
 */
export function checkSelection(items: ReadonlyArray<{ recipient: string; amount: string }>, funds: Funds): SelectionCheck {
  const problems: Record<string, AmountProblem> = {};
  let total = 0n;
  for (const it of items) {
    const a = parseAmount(it.amount);
    if (!a.ok) problems[it.recipient] = a.problem;
    else if (a.stroops > funds.firstTrancheCap) problems[it.recipient] = 'cap';
    else total += a.stroops;
  }
  const out: SelectionCheck = { ok: false, problems, total };
  if (items.length === 0) out.overall = 'empty';
  else if (Object.keys(problems).length === 0) {
    if (total > funds.usdc) out.overall = 'usdc';
    else if (items.length > openingCapacity(funds.xlm, funds.openingXlm)) out.overall = 'xlm';
  }
  out.ok = !out.overall && Object.keys(problems).length === 0;
  return out;
}

/** Check one tranche amount against the contract's USDC (no first-tranche cap after the first). */
export function checkTrancheAmount(text: string, usdc: bigint): AmountProblem | 'usdc' | null {
  const a = parseAmount(text);
  if (!a.ok) return a.problem;
  return a.stroops > usdc ? 'usdc' : null;
}

// ---------------------------------------------------------------- display helpers

export function shortAddress(a: string): string {
  return a.length <= 12 ? a : `${a.slice(0, 4)}…${a.slice(-4)}`;
}

export function shortHash(h: string): string {
  return h.length <= 16 ? h : `${h.slice(0, 8)}…${h.slice(-8)}`;
}

/** USDC amount without trailing zeros: 37.4200000 -> 37.42. */
export function displayUsdc(stroops: bigint): string {
  return fromStroops(stroops).replace(/\.?0+$/, '');
}

/** Approximate wall-clock time of a ledger, from a known ledger and its close time. */
export function ledgerTime(ledger: number, ref: { ledger: number; unixSeconds: number }): Date {
  return new Date((ref.unixSeconds + (ledger - ref.ledger) * SECONDS_PER_LEDGER) * 1000);
}

export function toHex(b: Uint8Array): string {
  return Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
}

export function fromHex(h: string): Uint8Array {
  if (!/^(?:[0-9a-f]{2})*$/i.test(h)) throw new Error('invalid hex');
  const out = new Uint8Array(h.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(h.slice(i * 2, i * 2 + 2), 16);
  return out;
}

/** Merge the kiosk inbox, ignoring tokens retired by a renewal or removal. */
export function mergeInbox(
  state: OrgState,
  records: ReadonlyArray<{ token: string }>,
  now: string,
  c: TokenCheck,
): { state: OrgState; added: number } {
  let next = state;
  let added = 0;
  for (const rec of records) {
    if (typeof rec?.token !== 'string') continue;
    const res = addRegistration(next, rec.token, 'kiosk', now, c);
    if (res.changed) {
      next = res.state;
      added++;
    }
  }
  return { state: next, added };
}
