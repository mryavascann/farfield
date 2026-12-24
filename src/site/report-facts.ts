/**
 * What the example report shows as fact. The list says who has which programme number; every amount, time
 * and total comes from the ledger records kept for its transactions, and a list that says anything else stops the build.
 */
import { toStroops } from '../core/network';
import { paymentReport, reportFileName, type PaidPeople } from '../org/payment-report';
import type { StoryOutcome } from './story';

/** One run of `npm run example:programme`. The people are invented, the transactions are not. */
export interface ExampleProgramme extends PaidPeople {
  /** When the run ended. */
  ranAt: string;
  contract: string;
  /** Turns a programme number into its claim ID. A real programme keeps this to itself; here nobody is behind the numbers. */
  salt: string;
  setup: Array<{ name: string; hash: string }>;
  registrations: Array<{ ref: string; recipient: string; payments: Array<{ hash: string; amount: string; tranche: number }> }>;
}

export interface ReportRow { ref: string; recipient: string; amount: bigint; tranche: number; hash: string; closedAt: string }
export interface ReportFacts {
  contract: string;
  people: number;
  payments: number;
  /** In stroops: what went to people, what the organisation had put into the contract, and the difference. */
  paid: bigint;
  deposited: bigint;
  left: bigint;
  /** The transaction that put it there. */
  deposit: string;
  /** In the order of the file: by the time the ledger closed. */
  rows: ReportRow[];
  csv: string;
  fileName: string;
}

const sum = (payments: ReadonlyArray<{ amount: string }>) => payments.reduce((total, { amount }) => total + toStroops(amount), 0n);

export async function reportFacts(programme: ExampleProgramme, outcome: (hash: string) => StoryOutcome): Promise<ReportFacts> {
  const { contract, registrations, setup } = programme;
  const rows = registrations.flatMap(({ ref, recipient, payments }) => payments.map(({ hash, amount, tranche }) =>
    ({ ref, recipient, amount: toStroops(amount), tranche, hash, closedAt: outcome(hash).closedAt })))
    .sort((a, b) => Date.parse(a.closedAt) - Date.parse(b.closedAt));
  const paid = [...new Set(rows.map(({ hash }) => hash))].flatMap((hash) => outcome(hash).payments);
  const line = (to: string, amount: bigint) => `${to} ${amount}`;
  if (paid.map(({ to, amount }) => line(to, toStroops(amount))).sort().join() !== rows.map(({ recipient, amount }) => line(recipient, amount)).sort().join()) {
    throw new Error('the example programme lists a person or an amount that the ledger does not');
  }
  const deposits = setup.filter(({ hash }) => outcome(hash).payments.some(({ to }) => to === contract));
  if (deposits.length !== 1) throw new Error(`the example programme has ${deposits.length} USDC deposits, not one`);
  const deposit = deposits[0]!.hash;
  const deposited = sum(outcome(deposit).payments.filter(({ to }) => to === contract));
  const total = sum(paid);
  return {
    contract, people: new Set(paid.map(({ to }) => to)).size, payments: paid.length, paid: total, deposited, left: deposited - total, deposit, rows,
    csv: await paymentReport(programme, async (hash) => {
      const { successful, closedAt } = outcome(hash);
      return { hash, successful, created_at: closedAt };
    }),
    fileName: reportFileName(new Date(rows.at(-1)!.closedAt)),
  };
}
