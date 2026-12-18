/**
 * Measure how many accounts one `open_and_pay` transaction can open on TESTNET.
 *
 *   npm run measure:batch
 *
 * 1. For n = 5, 10, 20, 30, 40, 50 (fresh recipient keys, offline trust signatures,
 *    0.01 USDC each): simulate and record instructions, entries, bytes, envelope size,
 *    contract event bytes and resource fee; compare with the per-transaction limits.
 * 2. Binary search for the largest n that passes.
 * 3. Submit that n for real and count `account_created` effects on Horizon.
 * 4. Submit n + 1 as a boundary check (expected to be rejected or to fail).
 * Output: docs/measurements/batch.json and docs/measurements/batch.md.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { SimulationFailed, type Opening, type PreparedCall } from '../src/core/disburser';
import {
  TESTNET_TX_LIMITS,
  eventBytesByName,
  exceededLimits,
  linearFit,
  maxCountUnder,
  metricFor,
  type ExceededLimit,
  type LimitName,
  type TxMetrics,
} from '../src/core/limits';
import { explorerTxUrl, fromStroops, toStroops } from '../src/core/network';
import { TxFailedError, horizonTransaction, latestLedger, operationResultCodes, transactionEffects, waitFor } from '../src/core/testnet';
import { jsonReplacer } from './lib/report';
import { attest, signOffline, type OfflineRecipient } from './lib/recipients';
import { ROOT, ensureOrganization, type Organization } from './lib/setup';

const SAMPLES = [5, 10, 20, 30, 40, 50];
const EXTENSION = [60, 80, 100, 130, 160, 200];
const AMOUNT = toStroops('0.01');
const OUT_DIR = resolve(ROOT, 'docs', 'measurements');

interface Sample {
  n: number;
  simulated: boolean;
  pass: boolean;
  error?: string;
  metrics?: TxMetrics;
  exceeded: ExceededLimit[];
  eventsByName?: Record<string, { count: number; bytes: number }>;
}

interface Submission {
  n: number;
  status: 'SUCCESS' | 'FAILED' | 'REJECTED';
  hash?: string;
  url?: string;
  feeCharged?: string;
  error?: string;
  accountCreatedOnHorizon?: number;
}

const log = (msg: string) => console.log(`[measure] ${msg}`);

class Pool {
  private readonly items: Array<{ r: OfflineRecipient; opening: Opening }> = [];
  constructor(
    private readonly org: Organization,
    private readonly lastKnownLedger: number,
    private readonly tag: string,
  ) {}

  async take(n: number): Promise<Array<{ r: OfflineRecipient; opening: Opening }>> {
    while (this.items.length < n) {
      const batch = Math.min(10, n - this.items.length);
      const start = this.items.length;
      // Sign one by one with the network locked, then attest (network) in parallel.
      const signed: OfflineRecipient[] = [];
      for (let k = 0; k < batch; k++) {
        const r = await signOffline(`${this.tag}/${start + k}`, this.lastKnownLedger, { useMnemonic: false });
        if (r.blockedNetworkCalls !== 0) throw new Error('offline signing attempted a network call');
        signed.push(r);
      }
      const made = await Promise.all(
        signed.map(async (r) => ({ r, opening: await attest(this.org.disburser, this.org.officer, r, AMOUNT) })),
      );
      this.items.push(...made);
    }
    return this.items.slice(0, n);
  }
}

async function prepare(org: Organization, pool: Pool, n: number): Promise<PreparedCall> {
  const items = await pool.take(n);
  return org.disburser.prepareOpenAndPay(
    items.map((x) => x.opening),
    items.map((x) => x.r.trustAuth),
    { admin: org.admin, sender: org.sender },
  );
}

async function measure(org: Organization, pool: Pool, n: number): Promise<Sample> {
  try {
    const p = await prepare(org, pool, n);
    const exceeded = exceededLimits(p.metrics);
    const s: Sample = {
      n,
      simulated: true,
      pass: exceeded.length === 0,
      metrics: p.metrics,
      exceeded,
      eventsByName: eventBytesByName(p.events),
    };
    log(
      `n=${n}: simulation ok, ${s.pass ? 'within limits' : `over ${exceeded.map((e) => e.limit).join(', ')}`} ` +
        `(writes ${p.metrics.readWriteEntries}, events ${p.metrics.contractEventsBytes} B, tx ${p.metrics.txSizeBytes} B, ` +
        `${(p.metrics.instructions / 1e6).toFixed(1)}M instr)`,
    );
    return s;
  } catch (e) {
    const error = e instanceof SimulationFailed ? e.detail : e instanceof Error ? e.message : String(e);
    log(`n=${n}: simulation failed: ${firstLine(error)}`);
    return { n, simulated: false, pass: false, error: trimError(error), exceeded: [] };
  }
}

function firstLine(s: string): string {
  return s.split('\n').find((l) => l.trim())?.trim().slice(0, 200) ?? '';
}

function trimError(s: string): string {
  return s.split('\n').filter((l) => l.trim()).slice(0, 6).join('\n').slice(0, 1200);
}

async function submit(org: Organization, pool: Pool, n: number): Promise<Submission> {
  try {
    const p = await prepare(org, pool, n);
    const res = await org.disburser.submit(p);
    log(`n=${n}: submitted ${res.hash}`);
    const items = await pool.take(n);
    const recipients = new Set(items.map((x) => x.r.publicKey));
    const effects = await waitFor(
      () => transactionEffects(res.hash),
      (e) => e.filter((x) => x.type === 'account_created' && recipients.has(x.account)).length >= n,
    );
    const created = effects.filter((x) => x.type === 'account_created' && recipients.has(x.account)).length;
    return { n, status: 'SUCCESS', hash: res.hash, url: explorerTxUrl(res.hash), feeCharged: res.feeCharged, accountCreatedOnHorizon: created };
  } catch (e) {
    if (e instanceof TxFailedError && e.message.startsWith('transaction')) {
      let codes: string[] = [];
      try {
        const htx = await waitFor(() => horizonTransaction(e.hash), (t) => !!t.hash);
        codes = operationResultCodes(htx.result_xdr);
      } catch {
        /* Horizon may lag; the RPC status is enough */
      }
      return { n, status: 'FAILED', hash: e.hash, url: explorerTxUrl(e.hash), error: `${e.message} ${codes.join(',')}`.trim() };
    }
    if (e instanceof TxFailedError) return { n, status: 'REJECTED', hash: e.hash, error: `${e.message} ${e.detail ?? ''}`.trim() };
    const msg = e instanceof SimulationFailed ? firstLine(e.detail) : e instanceof Error ? e.message : String(e);
    return { n, status: 'REJECTED', error: msg };
  }
}

interface Projection {
  limit: LimitName;
  max: number;
  perItem: number;
  fixed: number;
  maxN: number;
}

function project(samples: Sample[], value: (m: TxMetrics, s: Sample) => number, limit: LimitName): Projection {
  const pts = samples.filter((s) => s.metrics).map((s) => ({ n: s.n, value: value(s.metrics!, s) }));
  const fit = linearFit(pts);
  const max = TESTNET_TX_LIMITS[limit];
  return { limit, max, perItem: fit.perItem, fixed: fit.fixed, maxN: maxCountUnder(fit, max) };
}

const LIMIT_LABEL: Record<LimitName, string> = {
  instructions: 'CPU instructions (400,000,000)',
  diskReadEntries: 'disk read entries (200)',
  writeEntries: 'write entries (200)',
  writeBytes: 'write bytes (132,096)',
  txSizeBytes: 'transaction size (132,096 bytes)',
  contractEventsBytes: 'contract events size (16,384 bytes)',
};

function markdown(report: Record<string, unknown>, samples: Sample[], projections: Projection[], noOpened: Record<string, unknown>): string {
  const r = report as {
    measuredAt: string;
    contractId: string;
    largestPassingN: number;
    firstLimit: { name: LimitName; observedAt: number; detail: string };
    real: Submission;
    boundary: Submission | null;
  };
  const fmt = (v: number) => v.toLocaleString('en-US');
  const lines: string[] = [];
  lines.push('# Batch opening: how many accounts fit in one transaction');
  lines.push('');
  lines.push(
    `Measured on Stellar testnet on ${r.measuredAt.slice(0, 10)} with \`npm run measure:batch\`. Each item opens a new account ` +
      `(1.6 XLM), adds its USDC trustline with the recipient's offline \`trust\` signature, and pays 0.01 USDC, all inside one \`open_and_pay\` call. ` +
      `Contract: \`${r.contractId}\`.`,
  );
  lines.push('');
  lines.push(`**Largest n that fits: ${r.largestPassingN}.** First limit reached: **${LIMIT_LABEL[r.firstLimit.name]}** (${r.firstLimit.detail}).`);
  lines.push('');
  if (r.real.status === 'SUCCESS') {
    lines.push(
      `Real transaction with n = ${r.real.n}: [${r.real.hash}](${r.real.url}), ${r.real.accountCreatedOnHorizon} \`account_created\` effects on Horizon, fee ${fmt(Number(r.real.feeCharged))} stroops.`,
    );
  } else {
    lines.push(`Real transaction with n = ${r.real.n}: ${r.real.status} ${r.real.error ?? ''}`);
  }
  if (r.boundary) {
    lines.push('');
    const where = r.boundary.url ? `[${r.boundary.hash}](${r.boundary.url})` : 'not accepted by RPC';
    lines.push(`Boundary check with n = ${r.boundary.n}: ${r.boundary.status} (${where}${r.boundary.error ? `; ${r.boundary.error.slice(0, 160)}` : ''}).`);
  }
  lines.push('');
  lines.push('## Per-n simulation');
  lines.push('');
  lines.push('| n | Result | Instructions | Read entries | Write entries | Disk-read entries | Write bytes | Tx bytes | Event bytes | Resource fee (stroops) |');
  lines.push('|---:|---|---:|---:|---:|---:|---:|---:|---:|---:|');
  for (const s of [...samples].sort((a, b) => a.n - b.n)) {
    if (!s.metrics) {
      lines.push(`| ${s.n} | fail: ${firstLine(s.error ?? '').replace(/\|/g, '/')} | | | | | | | | |`);
      continue;
    }
    const m = s.metrics;
    const res = s.pass ? 'pass' : `over: ${s.exceeded.map((e) => e.limit).join(', ')}`;
    lines.push(
      `| ${s.n} | ${res} | ${fmt(m.instructions)} | ${m.readOnlyEntries} | ${m.readWriteEntries} | ${m.diskReadEntries} | ${fmt(m.writeBytes)} | ${fmt(m.txSizeBytes)} | ${fmt(m.contractEventsBytes)} | ${fmt(Number(m.resourceFee))} |`,
    );
  }
  lines.push('');
  lines.push('## Projection per limit');
  lines.push('');
  lines.push('Least-squares line over the simulated points: value = fixed + per-item × n.');
  lines.push('');
  lines.push('| Limit | Per item | Fixed | Largest n under the limit |');
  lines.push('|---|---:|---:|---:|');
  for (const p of [...projections].sort((a, b) => a.maxN - b.maxN)) {
    lines.push(`| ${LIMIT_LABEL[p.limit]} | ${fmt(Math.round(p.perItem))} | ${fmt(Math.round(p.fixed))} | ${p.maxN === Infinity ? '∞' : p.maxN} |`);
  }
  lines.push('');
  lines.push('## Contract events per item');
  lines.push('');
  const largest = [...samples].filter((s) => s.eventsByName).sort((a, b) => b.n - a.n)[0];
  if (largest?.eventsByName) {
    lines.push(`At n = ${largest.n}:`);
    lines.push('');
    lines.push('| Event | Count | Bytes | Bytes per item |');
    lines.push('|---|---:|---:|---:|');
    for (const [name, v] of Object.entries(largest.eventsByName)) {
      lines.push(`| \`${name}\` | ${v.count} | ${fmt(v.bytes)} | ${(v.bytes / largest.n).toFixed(1)} |`);
    }
    lines.push('');
  }
  const no = noOpened as { applies: boolean; maxN?: number; eventMaxN?: number; nextLimit?: LimitName; note: string };
  lines.push(`**Without the contract's own \`opened\` event:** ${no.note}`);
  lines.push('');
  lines.push('## Method');
  lines.push('');
  lines.push('- Every recipient is a fresh key that signs only `USDC_SAC.trust(recipient)` with the network locked; the officer signs the contract\'s `attestation_payload`.');
  lines.push('- Simulation is two-step (`record_allow_nonroot` for the admin entry, then `enforce` with the recipients\' signed entries). The envelope is signed by a separate sender account and measured as XDR.');
  lines.push('- Event bytes are the XDR size of every contract event plus the return value, which is what stellar-core counts against the 16,384-byte limit. Disk-read entries are the classic entries (accounts, trustlines) in the footprint.');
  lines.push('- Limits are the testnet per-transaction settings read on 18 December 2026: 200 write entries, 200 disk-read entries, 132,096 write bytes, 132,096 transaction bytes, 400,000,000 instructions, 16,384 bytes of contract events.');
  lines.push('');
  return lines.join('\n');
}

async function main(): Promise<number> {
  const org = await ensureOrganization();
  const measuredAt = new Date().toISOString();
  const pool = new Pool(org, await latestLedger(), `measure/${measuredAt}`);

  const samples: Sample[] = [];
  for (const n of SAMPLES) samples.push(await measure(org, pool, n));
  if (samples.every((s) => s.pass)) {
    for (const n of EXTENSION) {
      const s = await measure(org, pool, n);
      samples.push(s);
      if (!s.pass) break;
    }
  }
  const byN = new Map(samples.map((s) => [s.n, s]));
  const passing = samples.filter((s) => s.pass).map((s) => s.n);
  if (passing.length === 0) throw new Error('even the smallest batch did not pass');
  let lo = Math.max(...passing);
  let hi = Math.min(...samples.filter((s) => !s.pass && s.n > lo).map((s) => s.n), Infinity);
  if (hi === Infinity) throw new Error(`no failing n up to ${lo}; extend EXTENSION`);
  while (hi - lo > 1) {
    const mid = Math.floor((lo + hi) / 2);
    const s = await measure(org, pool, mid);
    byN.set(mid, s);
    if (s.pass) lo = mid;
    else hi = mid;
  }
  const all = [...byN.values()].sort((a, b) => a.n - b.n);
  const boundarySample = byN.get(hi)!;
  log(`largest passing n = ${lo}; n = ${hi} fails`);

  // Projections from all simulated points.
  const simulated = all.filter((s) => s.metrics);
  const limits = Object.keys(TESTNET_TX_LIMITS) as LimitName[];
  const projections = limits.map((l) => project(simulated, (m) => metricFor(l, m), l));
  const firstProjected = [...projections].sort((a, b) => a.maxN - b.maxN)[0]!;
  const firstLimit = boundarySample.exceeded[0]
    ? {
        name: boundarySample.exceeded[0].limit,
        observedAt: hi,
        detail: `n = ${hi} needs ${boundarySample.exceeded[0].value.toLocaleString('en-US')} against ${boundarySample.exceeded[0].max.toLocaleString('en-US')}`,
      }
    : { name: firstProjected.limit, observedAt: hi, detail: `simulation of n = ${hi} failed: ${firstLine(boundarySample.error ?? '')}` };

  // What n would be if the contract did not publish its own `opened` event.
  const openedBytes = (s: Sample) => s.eventsByName?.opened?.bytes ?? 0;
  const eventsNoOpened = project(simulated, (m, s) => m.contractEventsBytes - openedBytes(s), 'contractEventsBytes');
  const others = projections.filter((p) => p.limit !== 'contractEventsBytes');
  const nextOther = [...others].sort((a, b) => a.maxN - b.maxN)[0]!;
  const maxNoOpened = Math.min(eventsNoOpened.maxN, nextOther.maxN);
  const nextLimit: LimitName = eventsNoOpened.maxN <= nextOther.maxN ? 'contractEventsBytes' : nextOther.limit;
  const noOpened =
    firstLimit.name === 'contractEventsBytes'
      ? {
          applies: true,
          eventMaxN: eventsNoOpened.maxN,
          maxN: maxNoOpened,
          nextLimit,
          note:
            `the event limit is reached first. The \`opened\` event costs ${Math.round(
              (projections.find((p) => p.limit === 'contractEventsBytes')!.perItem - eventsNoOpened.perItem),
            )} bytes per item; without it events would allow n = ${eventsNoOpened.maxN}, and the batch would then stop at n = ${maxNoOpened} ` +
            `(${LIMIT_LABEL[nextLimit]}). Computed from the projection above; the contract was not changed.`,
        }
      : {
          applies: false,
          eventMaxN: eventsNoOpened.maxN,
          note: `not the binding limit here: the first limit is ${LIMIT_LABEL[firstLimit.name]}. Without \`opened\`, events alone would allow n = ${eventsNoOpened.maxN}.`,
        };
  log(`first limit: ${firstLimit.name} (${firstLimit.detail})`);

  // Real transaction with the largest passing n (step down if the network disagrees).
  // Each submission uses fresh recipients: a successful one binds its claims.
  const freshPool = async (tag: string) => new Pool(org, await latestLedger(), `measure/${measuredAt}/${tag}`);
  let real: Submission | null = null;
  for (let n = lo; n >= Math.max(1, lo - 2); n--) {
    real = await submit(org, await freshPool(`real-${n}`), n);
    if (real.status === 'SUCCESS') break;
    log(`n=${n}: ${real.status} ${real.error ?? ''}`);
  }
  if (!real) throw new Error('no submission attempted');
  const realOk = real.status === 'SUCCESS' && real.accountCreatedOnHorizon === real.n;
  log(`real n=${real.n}: ${real.status}, account_created on Horizon: ${real.accountCreatedOnHorizon ?? 0}`);

  // Boundary check: n + 1 is expected to be rejected or to fail on the ledger.
  let boundary: Submission | null = null;
  if (realOk) {
    boundary = await submit(org, await freshPool('boundary'), real.n + 1);
    log(`boundary n=${real.n + 1}: ${boundary.status} ${boundary.error ? firstLine(boundary.error) : ''}`);
  }

  const report = {
    network: 'testnet',
    measuredAt,
    contractId: org.contractId,
    wasmSha256: org.wasmSha256,
    amountPerItemUsdc: fromStroops(AMOUNT),
    openingXlm: '1.6000000',
    limits: TESTNET_TX_LIMITS,
    largestPassingN: lo,
    firstFailingN: hi,
    firstLimit,
    samples: all,
    projections,
    withoutOpenedEvent: noOpened,
    real,
    boundary,
  };
  mkdirSync(OUT_DIR, { recursive: true });
  writeFileSync(resolve(OUT_DIR, 'batch.json'), JSON.stringify(report, jsonReplacer, 2) + '\n');
  writeFileSync(resolve(OUT_DIR, 'batch.md'), markdown(report, all, projections, noOpened));
  log(`wrote docs/measurements/batch.json and docs/measurements/batch.md`);
  if (real.status === 'SUCCESS') console.log(`largest batch on chain: n = ${real.n} ${real.url}`);
  return realOk ? 0 : 1;
}

main().then(
  (code) => process.exit(code),
  (err: unknown) => {
    console.error('measure:batch failed:', err instanceof Error ? err.message : err);
    process.exit(1);
  },
);
