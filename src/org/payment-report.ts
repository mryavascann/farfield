/**
 * Payments as a CSV file: one row per confirmed tranche.
 * The amount and the programme number come from the panel; success and time come from the ledger.
 * The first seven columns carry the names of the Stellar Disbursement Platform's payment export.
 */
import { USDC, fromStroops, toStroops } from '../core/network';
import type { PaymentRecord } from './model';

/** The fields of Horizon's transaction record that the report relies on. */
export interface LedgerRecord {
  hash: string;
  successful: boolean;
  /** Closing time of the transaction's ledger. */
  created_at: string;
}

/** What the report needs of an organisation: who was paid, and with which transactions. */
export interface PaidPeople {
  registrations: ReadonlyArray<{ ref?: string; recipient: string; payments: ReadonlyArray<Pick<PaymentRecord, 'hash' | 'amount' | 'tranche'>> }>;
}

const COLUMNS = [
  'Receiver.ExternalID', 'ReceiverWallet.Address', 'Amount', 'Asset.Code', 'Asset.Issuer', 'StellarTransactionID', 'Status',
  'Tranche', 'LedgerClosedAt',
];
const READS_AT_ONCE = 5;

/** Spreadsheets run a cell that starts like a formula, so such a programme number gets a leading apostrophe. Some split cells at a semicolon. */
function cell(value: string): string {
  const safe = /^[=+\-@]/.test(value) ? `'${value}` : value;
  return /[",;\r\n]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe;
}

async function closingTimes(hashes: string[], read: (hash: string) => Promise<LedgerRecord>): Promise<Map<string, string>> {
  const times = new Map<string, string>();
  for (let i = 0; i < hashes.length; i += READS_AT_ONCE) {
    await Promise.all(hashes.slice(i, i + READS_AT_ONCE).map(async (hash) => {
      const record = await read(hash);
      if (record.hash !== hash || record.successful !== true || Number.isNaN(Date.parse(record.created_at))) {
        throw new Error(`the ledger does not confirm transaction ${hash}`);
      }
      times.set(hash, record.created_at);
    }));
  }
  return times;
}

export function countPayments(state: PaidPeople): number {
  return state.registrations.reduce((count, r) => count + r.payments.length, 0);
}

/** Rejects instead of leaving a payment out: a partial report would look complete. */
export async function paymentReport(state: PaidPeople, read: (hash: string) => Promise<LedgerRecord>): Promise<string> {
  const payments = state.registrations.flatMap((r) => r.payments.map((payment) => ({ ref: r.ref ?? '', recipient: r.recipient, payment })));
  const times = await closingTimes([...new Set(payments.map(({ payment }) => payment.hash))], read);
  const rows = payments
    .map((row) => ({ ...row, closedAt: times.get(row.payment.hash)! }))
    .sort((a, b) => Date.parse(a.closedAt) - Date.parse(b.closedAt))
    .map(({ ref, recipient, payment, closedAt }) => [
      ref, recipient, fromStroops(toStroops(payment.amount)), USDC.code, USDC.issuer, payment.hash, 'SUCCESS', String(payment.tranche), closedAt,
    ]);
  // The byte order mark makes Excel read programme numbers in any script as UTF-8.
  return '\uFEFF' + [COLUMNS, ...rows].map((row) => row.map(cell).join(',') + '\r\n').join('');
}

export function reportFileName(date: Date): string {
  return `farfield-payments-${date.toISOString().slice(0, 10)}.csv`;
}
