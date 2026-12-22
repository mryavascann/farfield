/** Flow results for the demo: one record per flow, printed and saved as JSON. */
import { describeError } from '../../src/core/disburser';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { explorerTxUrl } from '../../src/core/network';

export interface TxRef {
  label: string;
  hash: string;
  url: string;
  /** Status on the ledger as verified on Horizon. */
  ledgerStatus: 'SUCCESS' | 'FAILED';
}

export interface FlowResult {
  id: string;
  name: string;
  /** SKIPPED: an outside service (the anchor) could not be reached; not a failure. */
  status: 'PASS' | 'FAIL' | 'SKIPPED';
  txs: TxRef[];
  /** Verified facts. */
  facts: string[];
  /** Checks that did not hold. */
  problems: string[];
  /** Plain statements that are not checks (what was simulated, what was skipped). */
  notes: string[];
  details: Record<string, unknown>;
  error?: string;
  skipped?: string;
}

export const REJECTION_IDS = [...'abcdefghijkl'];
const TX_HASH = /^[0-9a-f]{64}$/;

export function rejectionEvidenceStatus(
  status: 'FAILED' | 'SUCCESS' | 'NOT_SUBMITTED',
  hash?: string,
  observed?: { hash: string; successful?: boolean },
): 'FAILED' | 'SIMULATION_ONLY' | 'UNEXPECTED_SUCCESS' {
  if (status === 'SUCCESS') return 'UNEXPECTED_SUCCESS';
  if (status === 'NOT_SUBMITTED' || !hash || !TX_HASH.test(hash) || observed?.hash !== hash) return 'SIMULATION_ONLY';
  if (observed.successful === false) return 'FAILED';
  return observed.successful === true ? 'UNEXPECTED_SUCCESS' : 'SIMULATION_ONLY';
}

export function summarizeFlowChecks(flows: readonly FlowResult[]): string {
  const passed = (match: (id: string) => boolean) => flows.filter((flow) => flow.status === 'PASS' && match(flow.id)).length;
  const local = passed((id) => id === '1');
  // The refusals of +2 never reach a ledger, so it is not counted as ledger evidence.
  const submission = passed((id) => id === '+2');
  const ledger = passed((id) => id !== '1' && id !== '+2');
  const skipped = flows.filter((flow) => flow.status === 'SKIPPED').length;
  return `${local} ${local === 1 ? 'flow' : 'flows'} verified locally, ${ledger} ${ledger === 1 ? 'flow' : 'flows'} passed ledger checks${submission ? `, ${submission} comparison checked at submission` : ''}${skipped ? `, ${skipped} skipped` : ''}`;
}

export class FlowRecorder {
  readonly txs: TxRef[] = [];
  readonly facts: string[] = [];
  readonly problems: string[] = [];
  readonly notes: string[] = [];
  readonly details: Record<string, unknown> = {};
  error: string | undefined;
  skipped: string | undefined;

  constructor(
    readonly id: string,
    readonly name: string,
  ) {}

  tx(label: string, hash: string, ledgerStatus: TxRef['ledgerStatus'] = 'SUCCESS'): void {
    this.txs.push({ label, hash, url: explorerTxUrl(hash), ledgerStatus });
  }

  check(ok: boolean, fact: string, whenFalse?: string): boolean {
    if (ok) this.facts.push(fact);
    else this.problems.push(whenFalse ?? `not verified: ${fact}`);
    return ok;
  }

  note(text: string): void {
    this.notes.push(text);
  }

  /** Mark the flow SKIPPED (outside service unavailable). Checks already made stay recorded. */
  skip(reason: string): void {
    this.skipped = reason;
  }

  fail(e: unknown): void {
    this.error = describeError(e);
    this.problems.push(`error: ${this.error}`);
  }

  result(): FlowResult {
    return {
      id: this.id,
      name: this.name,
      status: this.problems.length > 0 || this.error ? 'FAIL' : this.skipped ? 'SKIPPED' : 'PASS',
      txs: this.txs,
      facts: this.facts,
      problems: this.problems,
      notes: this.notes,
      details: this.details,
      ...(this.error ? { error: this.error } : {}),
      ...(this.skipped ? { skipped: this.skipped } : {}),
    };
  }
}

export function printFlow(r: FlowResult): void {
  console.log(`\n${r.id}. ${r.name}: ${r.status === 'SKIPPED' ? `SKIPPED: ${r.skipped}` : r.status}`);
  for (const t of r.txs) console.log(`   tx  ${t.label} (${t.ledgerStatus}) ${t.url}`);
  for (const f of r.facts) console.log(`   ok  ${f}`);
  for (const n of r.notes) console.log(`   --  ${n}`);
  for (const p of r.problems) console.log(`   !!  ${p}`);
}

export function printSummary(results: readonly FlowResult[]): void {
  const rows = results.map((r) => ({
    flow: `${r.id}. ${r.name}`,
    status: r.status,
    tx: r.txs.map((t) => `${t.hash.slice(0, 10)}… ${t.ledgerStatus}`).join(', ') || '-',
  }));
  const w1 = Math.max(4, ...rows.map((r) => r.flow.length));
  const w2 = 7;
  console.log('\nSummary');
  console.log(`${'Flow'.padEnd(w1)}  ${'Result'.padEnd(w2)}  Transactions`);
  console.log(`${'-'.repeat(w1)}  ${'-'.repeat(w2)}  ${'-'.repeat(12)}`);
  for (const r of rows) console.log(`${r.flow.padEnd(w1)}  ${r.status.padEnd(w2)}  ${r.tx}`);
}

export const jsonReplacer = (_k: string, v: unknown) =>
  typeof v === 'bigint' ? v.toString() : v instanceof Uint8Array ? Buffer.from(v).toString('hex') : v;

export function saveRun(dir: string, run: unknown): string {
  const runs = resolve(dir, 'runs');
  mkdirSync(runs, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const text = JSON.stringify(run, jsonReplacer, 2) + '\n';
  const file = resolve(runs, `${stamp}.json`);
  writeFileSync(file, text);
  writeFileSync(resolve(runs, 'latest.json'), text);
  return file;
}
