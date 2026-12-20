import { StrKey } from '@stellar/stellar-sdk/base';
import { toStroops } from '../core/network';
import { MAX_STROOPS, type ClassicAsset } from './move';
import { copy, type CopyKey } from './strings';

const BASE_RESERVE = 5_000_000n;
const REQUEST_TIMEOUT = 12_000;

type Json = Record<string, unknown>;

export interface AccountBalance {
  sequence: string;
  usdcBalance: bigint;
  availableUsdc: bigint;
  spendableXlm: bigint;
  canReceive: boolean;
  receiveCapacity: bigint;
}

export interface Payment {
  id: string;
  direction: 'received' | 'sent';
  amount: string;
  date: string;
  hash: string;
}

function invalid(): never {
  throw new Error('Invalid Horizon response');
}

function object(value: unknown): Json {
  if (value && typeof value === 'object' && !Array.isArray(value)) return value as Json;
  return invalid();
}

function text(value: unknown): string {
  if (typeof value === 'string' && value) return value;
  return invalid();
}

function count(value: unknown): bigint {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) return invalid();
  return BigInt(value);
}

function units(value: unknown): bigint {
  const amount = toStroops(text(value));
  return amount <= MAX_STROOPS ? amount : invalid();
}

function positive(value: bigint): bigint { return value > 0n ? value : 0n; }

function matchesAsset(row: Json, asset: ClassicAsset, prefix = ''): boolean {
  const type = row[`${prefix}asset_type`];
  return (type === 'credit_alphanum4' || type === 'credit_alphanum12')
    && row[`${prefix}asset_code`] === asset.code && row[`${prefix}asset_issuer`] === asset.issuer;
}

function parseAccount(value: unknown, recipient: string, asset: ClassicAsset): AccountBalance {
  const account = object(value);
  const sequence = text(account.sequence);
  if (account.account_id !== recipient || !/^\d+$/.test(sequence) || BigInt(sequence) > MAX_STROOPS || !Array.isArray(account.balances)) return invalid();
  const balances = account.balances.map(object);
  const native = balances.find((balance) => balance.asset_type === 'native');
  if (!native) return invalid();
  const reserve = BASE_RESERVE * positive(2n + count(account.subentry_count) + count(account.num_sponsoring ?? 0) - count(account.num_sponsored ?? 0));
  const spendableXlm = positive(units(native.balance) - units(native.selling_liabilities ?? '0') - reserve);
  const trust = balances.find((balance) => matchesAsset(balance, asset));
  const usdcBalance = trust ? units(trust.balance) : 0n;
  const canReceive = trust?.is_authorized === true;
  return {
    sequence, spendableXlm, usdcBalance, canReceive,
    availableUsdc: canReceive ? positive(usdcBalance - units(trust.selling_liabilities ?? '0')) : 0n,
    receiveCapacity: canReceive ? positive(units(trust.limit) - usdcBalance - units(trust.buying_liabilities ?? '0')) : 0n,
  };
}

function transactionHash(value: unknown): string {
  const hash = text(value);
  return /^[a-f0-9]{64}$/i.test(hash) ? hash : invalid();
}

function parsePayments(value: unknown, recipient: string, asset: ClassicAsset): Payment[] {
  const { records } = object(object(value)._embedded);
  if (!Array.isArray(records)) return invalid();
  const payments: Payment[] = [];
  for (const entry of records.slice(0, 10)) {
    const row = object(entry);
    if (row.type === 'invoke_host_function') {
      if (!Array.isArray(row.asset_balance_changes)) return invalid();
      for (const [index, entry] of row.asset_balance_changes.entries()) {
        const change = object(entry);
        if (!matchesAsset(change, asset)) continue;
        const direction = change.to === recipient ? 'received' : change.from === recipient ? 'sent' : undefined;
        if (direction) payments.push(parsePayment(row, direction, change.amount, `:${index}`));
        if (payments.length >= 10) return payments;
      }
      continue;
    }
    const path = row.type === 'path_payment_strict_receive' || row.type === 'path_payment_strict_send';
    if (row.type !== 'payment' && !path) continue;
    const receiving = row.to === recipient && matchesAsset(row, asset);
    const sending = row.from === recipient && matchesAsset(row, asset, path ? 'source_' : '');
    if (!receiving && !sending) continue;
    const amount = sending && !receiving && path ? row.source_amount : row.amount;
    payments.push(parsePayment(row, receiving ? 'received' : 'sent', amount));
    if (payments.length >= 10) return payments;
  }
  return payments;
}

function parsePayment(row: Json, direction: Payment['direction'], value: unknown, idSuffix = ''): Payment {
  const amount = text(value);
  const date = text(row.created_at);
  if (units(amount) === 0n || !Number.isFinite(Date.parse(date))) return invalid();
  return { id: text(row.id) + idSuffix, direction, amount, date, hash: transactionHash(row.transaction_hash) };
}

const paymentErrors: Record<string, CopyKey> = {
  op_no_trust: 'paymentNoTrust', op_underfunded: 'paymentUnderfunded',
  tx_bad_seq: 'paymentBadSequence', tx_insufficient_fee: 'paymentFee',
};

function paymentErrorKey(body: unknown): CopyKey {
  try {
    const result = object(object(object(body).extras).result_codes);
    const codes = [result.transaction, ...(Array.isArray(result.operations) ? result.operations : [])];
    for (const code of codes) {
      if (typeof code === 'string' && Object.prototype.hasOwnProperty.call(paymentErrors, code)) return paymentErrors[code]!;
    }
  } catch {
    return 'paymentFailed';
  }
  return 'paymentFailed';
}

export function paymentError(body: unknown): string {
  return copy[paymentErrorKey(body)];
}

export class PaymentSubmissionError extends Error {
  constructor(readonly key: CopyKey) { super(copy[key]); }
}

export function createHorizon(url: string, asset: ClassicAsset, fetcher: typeof fetch = fetch) {
  const base = url.replace(/\/+$/, '');

  async function request<T>(path: string, parse: (response: Response) => Promise<T>, init?: RequestInit): Promise<T> {
    const controller = new AbortController();
    const deadline = setTimeout(() => controller.abort(), REQUEST_TIMEOUT);
    try {
      const response = await fetcher(base + path, {
        cache: 'no-store', credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer', ...init, signal: controller.signal,
      });
      return await parse(response);
    } finally {
      clearTimeout(deadline);
    }
  }

  function accountPath(recipient: string): string {
    if (!StrKey.isValidEd25519PublicKey(recipient)) throw new Error('Invalid account address');
    return `/accounts/${recipient}`;
  }

  return {
    account: (recipient: string) => request(accountPath(recipient), async (response) => {
      if (response.status === 404) return null;
      if (!response.ok) return invalid();
      return parseAccount(await response.json(), recipient, asset);
    }),
    payments: (recipient: string) => request(`${accountPath(recipient)}/payments?order=desc&limit=10`, async (response) => {
      if (!response.ok) return invalid();
      return parsePayments(await response.json(), recipient, asset);
    }),
    submit: (envelope: string) => request('/transactions', async (response) => {
      if (!response.ok) {
        const body: unknown = await response.json().catch(() => null);
        const key = paymentErrorKey(body);
        throw new PaymentSubmissionError(response.status >= 500 && key === 'paymentFailed' ? 'paymentUncertain' : key);
      }
      return transactionHash(object(await response.json()).hash);
    }, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ tx: envelope }).toString(),
    }),
  };
}
